# Operating System concepts in Driver Alert AI

Three OS ideas were added to the drowsiness app. Each one fixes or measures a real behaviour of the app.

| # | OS concept | Where | What it fixes or shows |
|---|---|---|---|
| 1 | Race condition, critical section, mutex | `src/app/api/sessions/route.ts` | Two "Start Monitoring" requests for one driver failed with a CHECK error |
| 2 | Producer-consumer, bounded buffer, retry with backoff | `src/lib/eventQueue.ts`, `src/hooks/useSessionLogger.ts` | Events were lost forever when the database was down for a moment |
| 3 | Real-time deadline | `src/hooks/useDetection.ts`, `src/components/MetricsDisplay.tsx` | Shows how long the face model takes per frame and how many frames miss the 33.3 ms deadline |

## 1. Race condition on "Start Monitoring"

**The bug.** Starting a session is three steps in one transaction: close the driver's open session, find or create the threshold profile, insert the new session. When two requests for the same driver arrive together (double click, two tabs), both run these steps at the same time. Request B's `UPDATE ... SET ended_at = CURRENT_TIMESTAMP(3)` takes its time stamp when the statement starts, then waits for request A's row and closes A's brand-new session with an `ended_at` that is *earlier* than A's `started_at`. The CHECK constraint `ck_session_time` refuses it and the request fails with HTTP 500.

**The fix (mutex).** The transaction now starts with

```sql
SELECT driver_id FROM driver WHERE driver_id = ? FOR UPDATE;
```

This row lock works like a mutex per driver: the second request waits at this line until the first one commits. The three steps become a critical section that only one request runs at a time. Different drivers do not block each other.

**Measured** (MariaDB 10.11, `scripts/race-test.mjs`):

| Test | Lock OFF (`DEMO_DISABLE_LOCKS=1`) | Lock ON |
|---|---|---|
| 8 requests at once, 5 rounds | 8 succeeded, **32 failed** | **40 succeeded, 0 failed** |
| 2 requests at once (double click), 10 rounds | 14 succeeded, **6 failed** | **20 succeeded, 0 failed** |
| 20 requests at once, 3 rounds | not run | 60 succeeded, 0 failed |

In every case the database kept exactly one open session per driver (unique key `uq_one_open_session`).

Run it:

```
npm run dev                                   (terminal 1)
npm run test:race                             (terminal 2: 8 requests x 5 rounds)
node scripts/race-test.mjs 2 10               (double click, 10 rounds)
```

To show the bug, set `DEMO_DISABLE_LOCKS=1` in `.env.local`, restart `npm run dev`, and run the test again. Set it back to `0` afterwards.

## 2. Producer-consumer queue for events

**The bug.** `logEvent` sent each event once. If MySQL was down for a moment, the request failed, the event was marked as logged and never retried. It was lost.

**The fix.** `BoundedEventQueue` (`src/lib/eventQueue.ts`):

- **Producer:** the detector calls `logEvent`, which only adds the event to the buffer and returns at once. Detection never waits for the network.
- **Consumer:** one loop sends events to `/api/events`, one at a time and in order. A `busy` flag makes sure only one consumer runs (mutual exclusion).
- **Retry with backoff:** if the API answers 5xx or the network fails, the consumer waits 0.5 s, 1 s, 2 s, 4 s, 8 s and tries the same event again.
- **Bounded buffer:** at most 50 events wait. If it is full, the oldest waiting event is dropped and counted.
- **Permanent errors** (4xx, for example an event outside its session) are skipped, not retried forever.
- **Real detection time:** each event sends `ageMs`, how long ago it was detected. `/api/events` stores `detected_at = CURRENT_TIMESTAMP(3) - ageMs`, so an event sent late after an outage still has the time it really happened. The trigger `trg_event_in_session` still checks it.
- When monitoring stops, waiting events get up to 3 s to be sent before the session is closed.

The driver panel shows "Database not reachable. N events waiting in the queue, retrying automatically."

**Measured** (`npm run test:queue`, fake database down from 300 ms to 1100 ms, 20 events):

| | Saved | Lost |
|---|---|---|
| Old code (send once) | 6 of 20 | 14 |
| New queue | **20 of 20**, in order, 4 retries | **0** |

Bounded buffer check: 12 events into a queue of capacity 5 while the database is down: 5 waiting, 7 dropped.

Also tested against the real API: with MySQL stopped, `POST /api/events` answers 503 (the queue retries); after MySQL starts again it answers 201.

## 3. Real-time deadline per frame

At 30 FPS each frame has a budget of 33.3 ms. The detection loop now measures how long `detectForVideo` takes for every frame and shows two new cards under Real-Time Metrics:

- **Frame time:** average of the last 60 frames (green within the budget, amber up to 2x, red above).
- **Late frames:** the percentage of frames since Start that took longer than 33.3 ms.

Demo: start monitoring, then open several heavy browser tabs or a video. Frame time rises and the late-frame percentage grows, which means detection (and the alarm) reacts later. This connects to real-time scheduling: a missed deadline is a failure even if the answer is correct.

## Files changed

```
src/app/api/sessions/route.ts      per-driver lock (mutex)
src/app/api/events/route.ts        ageMs -> real detection time
src/lib/db.ts                      HTTP codes for CHECK, deadlock, lock timeout
src/lib/eventQueue.ts              NEW: bounded producer-consumer queue
src/hooks/useSessionLogger.ts      uses the queue
src/hooks/useDetection.ts          frame timing
src/lib/types.ts                   frameMs, lateFrames, totalFrames, FRAME_BUDGET_MS
src/components/MetricsDisplay.tsx  two new cards
src/components/SessionPicker.tsx   queue status text
src/app/page.tsx                   passes queue stats
scripts/race-test.mjs              NEW: race condition demo
scripts/queue-test.mjs             NEW: producer-consumer demo
package.json                       test:race, test:queue
.env.local.example                 DEMO_DISABLE_LOCKS
```

No database schema change is needed.
