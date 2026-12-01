import { describe, expect, it } from "vitest";
import { ScraperEngine } from "./engine";
import type { JobRecord, JobStore } from "../store/jobs";

/**
 * The engine's scan queue, tested without a browser: the real run() decides
 * who waits, and runNow() (the part that scrapes) is replaced by a stand-in
 * that finishes when the test says so.
 */
function setup(limit = 1) {
  const statuses = new Map<string, string>();
  const events: Array<[string, unknown]> = [];
  const jobs = new Map<string, JobRecord>();
  const store = {
    updateStatus: (id: string, s: string) => void statuses.set(id, s),
    updateData: () => {},
    get: (id: string) => jobs.get(id),
    all: () => [...jobs.values()],
  } as unknown as JobStore;
  const engine = new ScraperEngine("/tmp", (c, d) => void events.push([c, d]), store);
  engine.setMaxConcurrent(limit);

  const started: string[] = [];
  const finishers = new Map<string, () => void>();
  (engine as unknown as { runNow: (j: JobRecord) => Promise<void> }).runNow = (job) => {
    started.push(job.id);
    return new Promise<void>((resolve) => finishers.set(job.id, resolve));
  };

  const job = (id: string, status = "pending"): JobRecord => {
    const j: JobRecord = { id, name: id, date: "2026-01-01T00:00:00Z", status, data: {} };
    jobs.set(id, j);
    return j;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { engine, statuses, events, started, finishers, job, tick };
}

describe("ScraperEngine queue", () => {
  it("runs one job at a time and starts the next when it ends", async () => {
    const t = setup(1);
    const a = t.job("a");
    const b = t.job("b");
    const c = t.job("c");
    void t.engine.run(a);
    void t.engine.run(b);
    void t.engine.run(c);
    await t.tick();

    expect(t.started).toEqual(["a"]);
    expect(t.statuses.get("b")).toBe("queued");
    expect(t.statuses.get("c")).toBe("queued");
    expect(t.engine.isQueued("b")).toBe(true);

    t.finishers.get("a")!();
    await t.tick();
    expect(t.started).toEqual(["a", "b"]);
    expect(t.engine.isQueued("b")).toBe(false);
    expect(t.engine.isQueued("c")).toBe(true);

    t.finishers.get("b")!();
    await t.tick();
    expect(t.started).toEqual(["a", "b", "c"]);
  });

  it("runs as many at once as allowed, and a raised limit starts waiting jobs", async () => {
    const t = setup(2);
    for (const id of ["a", "b", "c", "d"]) void t.engine.run(t.job(id));
    await t.tick();
    expect(t.started).toEqual(["a", "b"]);

    t.engine.setMaxConcurrent(4);
    await t.tick();
    expect(t.started).toEqual(["a", "b", "c", "d"]);
  });

  it("cancelling a queued job takes it out of the line without ever running it", async () => {
    const t = setup(1);
    void t.engine.run(t.job("a"));
    void t.engine.run(t.job("b"));
    void t.engine.run(t.job("c"));
    await t.tick();

    t.engine.cancel("b");
    await t.tick();
    expect(t.statuses.get("b")).toBe("cancelled");
    expect(t.events.some(([ch, d]) => ch === "job:cancelled" && d === "b")).toBe(true);

    t.finishers.get("a")!();
    await t.tick();
    expect(t.started).toEqual(["a", "c"]); // b never ran
  });

  it("pausing a queued job marks it paused and it can be resumed later", async () => {
    const t = setup(1);
    void t.engine.run(t.job("a"));
    const b = t.job("b");
    void t.engine.run(b);
    await t.tick();

    t.engine.pause("b");
    expect(t.statuses.get("b")).toBe("paused");
    expect(t.engine.isQueued("b")).toBe(false);

    b.status = "paused";
    expect(t.engine.resume("b")).toBe(true); // goes back in the line
    await t.tick();
    expect(t.engine.isQueued("b")).toBe(true);
    expect(t.statuses.get("b")).toBe("queued");
  });

  it("will not resume a job that is already waiting, and does not queue it twice", async () => {
    const t = setup(1);
    void t.engine.run(t.job("a"));
    const b = t.job("b");
    void t.engine.run(b);
    void t.engine.run(b); // a second request for the same job
    await t.tick();
    expect(t.engine.resume("b")).toBe(false);

    t.finishers.get("a")!();
    await t.tick();
    expect(t.started).toEqual(["a", "b"]); // b once
  });

  it("frees the slot even when a job fails", async () => {
    const t = setup(1);
    const a = t.job("a");
    (t.engine as unknown as { runNow: () => Promise<void> }).runNow = () =>
      Promise.reject(new Error("boom"));
    await t.engine.run(a).catch(() => {});
    (t.engine as unknown as { runNow: (j: JobRecord) => Promise<void> }).runNow = (j) => {
      t.started.push(j.id);
      return Promise.resolve();
    };
    await t.engine.run(t.job("b"));
    expect(t.started).toEqual(["b"]);
  });
});
