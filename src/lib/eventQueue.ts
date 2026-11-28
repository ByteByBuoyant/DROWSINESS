// ──────────────────────────────────────────────
// Bounded event queue (producer-consumer)
//
// OS concept: the detector is the PRODUCER (it creates events at any time),
// and one CONSUMER sends them to the database one by one. Between them is a
// bounded buffer. Only one consumer runs at a time (mutual exclusion through
// the `busy` flag), so events reach MySQL in the same order they happened.
// If the database is down the consumer waits and retries with exponential
// backoff instead of losing the event. If the buffer is full, the oldest
// waiting event is dropped and counted.
// ──────────────────────────────────────────────

/** Thrown by the send function when retrying makes no sense (bad data, closed session). */
export class PermanentSendError extends Error {}

export interface QueueStats {
  /** events in the buffer, including the one being sent */
  waiting: number;
  sent: number;
  retries: number;
  dropped: number;
  rejected: number;
  /** false after a failed send, true again after the next success */
  online: boolean;
}

export interface QueueOptions {
  capacity?: number;
  firstRetryMs?: number;
  maxRetryMs?: number;
  /** replaceable for tests */
  sleep?: (ms: number) => Promise<void>;
  onChange?: (stats: QueueStats) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class BoundedEventQueue<T> {
  private buf: T[] = [];
  private busy = false; // true while the consumer loop runs (only one at a time)
  private stopped = false;
  private stats: QueueStats = { waiting: 0, sent: 0, retries: 0, dropped: 0, rejected: 0, online: true };
  private readonly send: (item: T) => Promise<void>;
  private readonly capacity: number;
  private readonly firstRetryMs: number;
  private readonly maxRetryMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onChange?: (stats: QueueStats) => void;
  private idleWaiters: Array<() => void> = [];

  constructor(send: (item: T) => Promise<void>, opts: QueueOptions = {}) {
    this.send = send;
    this.capacity = opts.capacity ?? 50;
    this.firstRetryMs = opts.firstRetryMs ?? 500;
    this.maxRetryMs = opts.maxRetryMs ?? 8000;
    this.sleep = opts.sleep ?? defaultSleep;
    this.onChange = opts.onChange;
  }

  /** Producer side: add an event. Never blocks the detector. */
  push(item: T): void {
    if (this.stopped) return;
    if (this.buf.length >= this.capacity) {
      // keep the event that is being sent right now (index 0 while busy)
      this.buf.splice(this.busy ? 1 : 0, 1);
      this.stats.dropped++;
    }
    this.buf.push(item);
    this.notify();
    void this.drain();
  }

  /** Consumer side: send events in order, one at a time. */
  private async drain(): Promise<void> {
    if (this.busy) return; // another consumer is already running
    this.busy = true;
    let delay = this.firstRetryMs;
    try {
      while (this.buf.length > 0 && !this.stopped) {
        const item = this.buf[0];
        try {
          await this.send(item);
          this.buf.shift();
          this.stats.sent++;
          this.stats.online = true;
          delay = this.firstRetryMs;
        } catch (err) {
          if (err instanceof PermanentSendError) {
            this.buf.shift(); // retrying cannot help, skip it
            this.stats.rejected++;
          } else {
            this.stats.online = false;
            this.stats.retries++;
            this.notify();
            await this.sleep(delay);
            delay = Math.min(delay * 2, this.maxRetryMs);
            continue;
          }
        }
        this.notify();
      }
    } finally {
      this.busy = false;
      this.notify();
      if (this.buf.length === 0) {
        this.idleWaiters.forEach((w) => w());
        this.idleWaiters = [];
      }
    }
  }

  /** Resolves when the buffer is empty, or after timeoutMs. Returns true if empty. */
  flush(timeoutMs = 3000): Promise<boolean> {
    if (this.buf.length === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(this.buf.length === 0), timeoutMs);
      this.idleWaiters.push(() => {
        clearTimeout(t);
        resolve(true);
      });
    });
  }

  stop(): void {
    this.stopped = true;
  }

  getStats(): QueueStats {
    return { ...this.stats, waiting: this.buf.length };
  }

  private notify(): void {
    this.onChange?.(this.getStats());
  }
}
