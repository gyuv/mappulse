/**
 * Streaming lead pipeline: places flow in from the grid scanner and are
 * enriched by a pool of workers while scanning continues, so leads appear
 * seconds after the first tile instead of after the whole grid.
 *
 * Replaces fixed batches of 3 (Promise.allSettled), where one slow website
 * stalled the other two slots.
 */

/** Counting semaphore (e.g. to cap concurrent browser pages). */
export class Semaphore {
  private waiters: Array<() => void> = [];
  private active = 0;

  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiters.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiters.shift()?.();
    }
  }

  get inUse(): number {
    return this.active;
  }
}

export interface PipelineStats {
  queued: number;
  active: number;
  done: number;
  failed: number;
}

export class LeadPipeline<T> {
  private queue: T[] = [];
  private active = 0;
  private done = 0;
  private failed = 0;
  private idleWaiters: Array<() => void> = [];
  private closed = false;

  constructor(
    private readonly opts: {
      concurrency: number;
      worker: (item: T) => Promise<void>;
      signal?: AbortSignal;
      onStats?: (s: PipelineStats) => void;
    }
  ) {
    opts.signal?.addEventListener("abort", () => {
      // Stop taking new work; in-flight items finish (they watch the signal).
      this.queue = [];
      this.maybeIdle();
    });
  }

  push(item: T): void {
    if (this.closed || this.opts.signal?.aborted) return;
    this.queue.push(item);
    this.pump();
  }

  /** Resolves once the queue is empty and no worker is active. */
  drain(): Promise<void> {
    if (this.queue.length === 0 && this.active === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  /** No more pushes; resolves when drained. */
  close(): Promise<void> {
    this.closed = true;
    return this.drain();
  }

  get stats(): PipelineStats {
    return { queued: this.queue.length, active: this.active, done: this.done, failed: this.failed };
  }

  private pump(): void {
    while (
      this.active < this.opts.concurrency &&
      this.queue.length > 0 &&
      !this.opts.signal?.aborted
    ) {
      const item = this.queue.shift()!;
      this.active++;
      this.report();
      this.opts
        .worker(item)
        .then(
          () => this.done++,
          () => this.failed++
        )
        .finally(() => {
          this.active--;
          this.report();
          this.pump();
          this.maybeIdle();
        });
    }
  }

  private report(): void {
    this.opts.onStats?.(this.stats);
  }

  private maybeIdle(): void {
    if (this.active === 0 && this.queue.length === 0) {
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      waiters.forEach((w) => w());
    }
  }
}
