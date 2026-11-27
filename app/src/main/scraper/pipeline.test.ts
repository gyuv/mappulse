import { describe, expect, it } from "vitest";
import { LeadPipeline, Semaphore } from "./pipeline";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("LeadPipeline", () => {
  it("processes everything with bounded concurrency and no head-of-line blocking", async () => {
    let active = 0;
    let peak = 0;
    const finished: number[] = [];
    const p = new LeadPipeline<number>({
      concurrency: 3,
      worker: async (n) => {
        active++;
        peak = Math.max(peak, active);
        await tick(n === 0 ? 80 : 5); // item 0 is a slow website
        active--;
        finished.push(n);
      },
    });
    for (let i = 0; i < 10; i++) p.push(i);
    await p.drain();
    expect(finished).toHaveLength(10);
    expect(peak).toBe(3);
    // Fast items finished while the slow one was still running.
    expect(finished.indexOf(0)).toBeGreaterThan(5);
    expect(p.stats).toEqual({ queued: 0, active: 0, done: 10, failed: 0 });
  });

  it("counts failures without stopping", async () => {
    const p = new LeadPipeline<number>({
      concurrency: 2,
      worker: async (n) => {
        if (n % 2) throw new Error("x");
      },
    });
    [1, 2, 3, 4].forEach((n) => p.push(n));
    await p.drain();
    expect(p.stats).toMatchObject({ done: 2, failed: 2 });
  });

  it("drops queued work on abort and still drains", async () => {
    const ctl = new AbortController();
    let ran = 0;
    const p = new LeadPipeline<number>({
      concurrency: 1,
      signal: ctl.signal,
      worker: async () => {
        ran++;
        await tick(20);
      },
    });
    for (let i = 0; i < 5; i++) p.push(i);
    ctl.abort();
    await p.drain();
    expect(ran).toBe(1);
  });

  it("resolves drain immediately when idle", async () => {
    const p = new LeadPipeline<number>({ concurrency: 1, worker: async () => {} });
    await expect(p.drain()).resolves.toBeUndefined();
  });
});

describe("Semaphore", () => {
  it("caps concurrent holders", async () => {
    const s = new Semaphore(2);
    let active = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        s.run(async () => {
          active++;
          peak = Math.max(peak, active);
          await tick(5);
          active--;
        })
      )
    );
    expect(peak).toBe(2);
  });
});
