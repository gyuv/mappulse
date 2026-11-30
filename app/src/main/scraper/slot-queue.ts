/**
 * A first-in, first-out limit on how many jobs run at once.
 *
 * Every scan starts a real browser and a worker pool, so running several at
 * the same time loads the machine and makes Google push back sooner. The
 * engine asks for a slot before it starts a job and gives it back when the
 * job ends (finished, paused, cancelled or failed). While every slot is
 * taken, the job waits here, in the order it was asked for.
 *
 * Electron-free and has no timers, so it is easy to test.
 */

interface Waiter {
  id: string;
  resolve: (granted: boolean) => void;
}

export const MAX_CONCURRENT_JOBS = 8;

export function clampConcurrency(n: unknown): number {
  const v = typeof n === "number" && Number.isFinite(n) ? Math.floor(n) : 1;
  return Math.min(MAX_CONCURRENT_JOBS, Math.max(1, v));
}

export class SlotQueue {
  private active = 0;
  private limit: number;
  private readonly waiting: Waiter[] = [];

  constructor(limit = 1) {
    this.limit = clampConcurrency(limit);
  }

  get concurrency(): number {
    return this.limit;
  }

  /** Jobs holding a slot right now. */
  get activeCount(): number {
    return this.active;
  }

  /** Ids waiting for a slot, in the order they will start. */
  get waitingIds(): string[] {
    return this.waiting.map((w) => w.id);
  }

  isWaiting(id: string): boolean {
    return this.waiting.some((w) => w.id === id);
  }

  /** True when a job asking now would have to wait. */
  wouldWait(): boolean {
    return this.active >= this.limit;
  }

  /** 1-based place in the line, or 0 when the job is not waiting. */
  position(id: string): number {
    return this.waiting.findIndex((w) => w.id === id) + 1;
  }

  /**
   * Resolves `true` once the caller holds a slot; the caller must then call
   * `release()` exactly once. Resolves `false` if the job was taken out of the
   * line with `remove()` before its turn. A job already waiting is not queued
   * a second time: the second call resolves `false` at once.
   */
  acquire(id: string): Promise<boolean> {
    if (this.isWaiting(id)) return Promise.resolve(false);
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => this.waiting.push({ id, resolve }));
  }

  /** Give a slot back; the next job in line, if any, starts. */
  release(): void {
    if (this.active > 0) this.active--;
    this.pump();
  }

  /** Take a waiting job out of the line. Returns false if it was not waiting. */
  remove(id: string): boolean {
    const i = this.waiting.findIndex((w) => w.id === id);
    if (i < 0) return false;
    const [w] = this.waiting.splice(i, 1);
    w!.resolve(false);
    return true;
  }

  /** Change the limit; raising it starts waiting jobs immediately. */
  setConcurrency(n: unknown): void {
    this.limit = clampConcurrency(n);
    this.pump();
  }

  private pump(): void {
    while (this.active < this.limit && this.waiting.length > 0) {
      const w = this.waiting.shift()!;
      this.active++;
      w.resolve(true);
    }
  }
}
