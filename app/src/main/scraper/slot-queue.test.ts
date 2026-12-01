import { describe, expect, it } from "vitest";
import { clampConcurrency, MAX_CONCURRENT_JOBS, SlotQueue } from "./slot-queue";

/** Let queued promise callbacks run. */
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("clampConcurrency", () => {
  it("keeps whole numbers from 1 to the maximum", () => {
    expect(clampConcurrency(3)).toBe(3);
    expect(clampConcurrency(0)).toBe(1);
    expect(clampConcurrency(-4)).toBe(1);
    expect(clampConcurrency(99)).toBe(MAX_CONCURRENT_JOBS);
    expect(clampConcurrency(2.9)).toBe(2);
  });
  it("falls back to 1 for anything that is not a number", () => {
    expect(clampConcurrency(undefined)).toBe(1);
    expect(clampConcurrency("4")).toBe(1);
    expect(clampConcurrency(NaN)).toBe(1);
  });
});

describe("SlotQueue", () => {
  it("defaults to one job at a time", () => {
    const q = new SlotQueue();
    expect(q.concurrency).toBe(1);
  });

  it("grants a free slot at once and makes the next job wait", async () => {
    const q = new SlotQueue(1);
    expect(q.wouldWait()).toBe(false);
    expect(await q.acquire("a")).toBe(true);
    expect(q.activeCount).toBe(1);
    expect(q.wouldWait()).toBe(true);

    let granted: boolean | null = null;
    void q.acquire("b").then((g) => (granted = g));
    await tick();
    expect(granted).toBeNull();
    expect(q.waitingIds).toEqual(["b"]);
    expect(q.position("b")).toBe(1);
  });

  it("starts waiting jobs in the order they asked, as slots free up", async () => {
    const q = new SlotQueue(1);
    await q.acquire("a");
    const order: string[] = [];
    void q.acquire("b").then(() => order.push("b"));
    void q.acquire("c").then(() => order.push("c"));
    await tick();
    expect(order).toEqual([]);

    q.release(); // a done
    await tick();
    expect(order).toEqual(["b"]);
    expect(q.activeCount).toBe(1);

    q.release(); // b done
    await tick();
    expect(order).toEqual(["b", "c"]);
  });

  it("never runs more than the limit", async () => {
    const q = new SlotQueue(2);
    await q.acquire("a");
    await q.acquire("b");
    let third = false;
    void q.acquire("c").then(() => (third = true));
    await tick();
    expect(q.activeCount).toBe(2);
    expect(third).toBe(false);
  });

  it("removes a waiting job and tells it it was not granted", async () => {
    const q = new SlotQueue(1);
    await q.acquire("a");
    const result = q.acquire("b");
    expect(q.remove("b")).toBe(true);
    expect(await result).toBe(false);
    expect(q.waitingIds).toEqual([]);
    expect(q.remove("b")).toBe(false);
  });

  it("does not queue the same job twice", async () => {
    const q = new SlotQueue(1);
    await q.acquire("a");
    void q.acquire("b");
    expect(await q.acquire("b")).toBe(false);
    expect(q.waitingIds).toEqual(["b"]);
  });

  it("starts waiting jobs straight away when the limit is raised", async () => {
    const q = new SlotQueue(1);
    await q.acquire("a");
    const started: string[] = [];
    void q.acquire("b").then(() => started.push("b"));
    void q.acquire("c").then(() => started.push("c"));
    await tick();
    q.setConcurrency(3);
    await tick();
    expect(started).toEqual(["b", "c"]);
    expect(q.activeCount).toBe(3);
  });

  it("lowering the limit does not stop running jobs but holds new ones", async () => {
    const q = new SlotQueue(3);
    await q.acquire("a");
    await q.acquire("b");
    await q.acquire("c");
    q.setConcurrency(1);
    expect(q.activeCount).toBe(3);
    let d = false;
    void q.acquire("d").then(() => (d = true));
    q.release(); // 2 active
    q.release(); // 1 active
    await tick();
    expect(d).toBe(false);
    q.release(); // 0 active: now d may start
    await tick();
    expect(d).toBe(true);
  });

  it("ignores a release when nothing is active", () => {
    const q = new SlotQueue(1);
    q.release();
    expect(q.activeCount).toBe(0);
  });
});
