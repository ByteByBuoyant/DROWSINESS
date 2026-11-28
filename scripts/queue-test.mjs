// OS demo 2: producer-consumer queue (src/lib/eventQueue.ts)
//
// No browser, camera or database needed:  node scripts/queue-test.mjs
//
// A fake "database" goes down for a while. The detector (producer) keeps
// creating events. We compare:
//   OLD: send each event once, give up if it fails (the old useSessionLogger)
//   NEW: BoundedEventQueue, one consumer, retries with backoff, keeps order

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import ts from "typescript";

// load the real TypeScript queue used by the app
const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "..", "src", "lib", "eventQueue.ts"), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const tmp = path.join(os.tmpdir(), `eventQueue-${process.pid}.mjs`);
fs.writeFileSync(tmp, js);
const { BoundedEventQueue } = await import(pathToFileURL(tmp).href);
fs.unlinkSync(tmp);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EVENTS = 20;          // events produced, one every 50 ms (1 s in total)
const DOWN_FROM = 300;      // database goes down at 300 ms
const DOWN_UNTIL = 1100;    // and comes back at 1100 ms

function fakeDatabase() {
  const t0 = Date.now();
  const saved = [];
  return {
    saved,
    async insert(ev) {
      await sleep(5 + Math.random() * 25); // network + SQL time, random so requests can overtake each other
      const t = Date.now() - t0;
      if (t >= DOWN_FROM && t < DOWN_UNTIL) throw new Error("ECONNREFUSED");
      saved.push(ev.n);
    },
  };
}

async function runOld() {
  const db = fakeDatabase();
  let lost = 0;
  const inflight = [];
  for (let n = 1; n <= EVENTS; n++) {
    inflight.push(db.insert({ n }).catch(() => lost++)); // fire and forget, like the old code
    await sleep(50);
  }
  await Promise.all(inflight);
  return { saved: db.saved, lost };
}

async function runNew() {
  const db = fakeDatabase();
  const q = new BoundedEventQueue((ev) => db.insert(ev), { capacity: 50, firstRetryMs: 100, maxRetryMs: 400 });
  for (let n = 1; n <= EVENTS; n++) {
    q.push({ n });
    await sleep(50);
  }
  await q.flush(5000);
  return { saved: db.saved, stats: q.getStats() };
}

const inOrder = (a) => a.every((v, i) => i === 0 || a[i - 1] < v);

console.log(`\n${EVENTS} events, one every 50 ms. The database is DOWN from ${DOWN_FROM} to ${DOWN_UNTIL} ms.\n`);
const old = await runOld();
console.log("OLD (send once, no queue)");
console.log(`  saved ${old.saved.length} of ${EVENTS}, lost ${old.lost}`);
console.log(`  order kept: ${inOrder(old.saved) ? "yes" : "NO"}   saved order: ${old.saved.join(", ")}`);

const neu = await runNew();
console.log("\nNEW (bounded producer-consumer queue)");
console.log(`  saved ${neu.saved.length} of ${EVENTS}, lost ${EVENTS - neu.saved.length}, retries ${neu.stats.retries}, dropped ${neu.stats.dropped}`);
console.log(`  order kept: ${inOrder(neu.saved) ? "yes" : "NO"}   saved order: ${neu.saved.join(", ")}`);

// bounded buffer: what happens when the outage is longer than the buffer
const small = new BoundedEventQueue(async () => { throw new Error("down"); }, { capacity: 5, firstRetryMs: 1000 });
for (let n = 1; n <= 12; n++) small.push({ n });
const s = small.getStats();
small.stop();
console.log(`\nBounded buffer: 12 events into a queue of capacity 5 while the database is down`);
console.log(`  waiting ${s.waiting}, dropped ${s.dropped} (oldest waiting events are dropped, the newest are kept)\n`);
process.exit(0);
