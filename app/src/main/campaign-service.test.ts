import { describe, expect, it } from "vitest";
import {
  CampaignService,
  MAX_CHUNKS,
  MAX_RADIUS_M,
  type CampaignPorts,
  type CampaignRequest,
} from "./campaign-service";
import type { JobData, JobRecord } from "./store/jobs";
import type { JobSummary } from "./store/scan-store";

/** An in-memory stand-in for the app: jobs, a summary per job, and a log of what was asked. */
function fakeApp() {
  const jobs: JobRecord[] = [];
  const summaries = new Map<string, JobSummary>();
  const log: string[] = [];
  let n = 0;
  const ports: CampaignPorts = {
    jobs: { all: () => jobs },
    summary: (id) => summaries.get(id) ?? null,
    start: (request, extra: Partial<JobData>) => {
      const job: JobRecord = {
        id: `job-${++n}`,
        name: String(request.name),
        date: new Date(2026, 0, 1, 0, 0, n).toISOString(),
        status: "pending",
        data: { ...(request as unknown as JobData), ...extra },
      };
      jobs.push(job);
      log.push(`start ${job.id}`);
      return job;
    },
    pause: (id) => void log.push(`pause ${id}`),
    resume: (id) => {
      log.push(`resume ${id}`);
      return true;
    },
    cancel: (id) => void log.push(`cancel ${id}`),
  };
  const set = (id: string, status: string, s?: Partial<JobSummary>) => {
    jobs.find((j) => j.id === id)!.status = status;
    if (s)
      summaries.set(id, {
        tilesTotal: 0,
        tilesDone: 0,
        tilesFailed: 0,
        places: 0,
        placesDone: 0,
        withEmail: 0,
        withPhone: 0,
        ...s,
      });
  };
  return { ports, jobs, log, set };
}

const request = (over: Partial<CampaignRequest> = {}): CampaignRequest => ({
  name: "Riyadh IT",
  keywords: ["IT company", "software company"],
  strategy: "standard",
  chunks: [
    { label: "Centre", lat: 24.7136, lon: 46.6753, radius_m: 20_000 },
    { label: "North", lat: 24.9, lon: 46.7, radius_m: 20_000 },
    { label: "East", lat: 24.75, lon: 46.95, radius_m: 20_000 },
  ],
  ...over,
});

describe("CampaignService.create", () => {
  it("starts one job per chunk, in order, all tagged with the campaign", () => {
    const app = fakeApp();
    const { campaignId, jobs } = new CampaignService(app.ports).create(request());

    expect(jobs).toHaveLength(3);
    expect(app.log).toEqual(["start job-1", "start job-2", "start job-3"]);
    expect(new Set(jobs.map((j) => j.data.campaign_id))).toEqual(new Set([campaignId]));
    expect(jobs.map((j) => j.data.campaign_chunk)).toEqual(["Centre", "North", "East"]);
    expect(jobs.map((j) => j.data.campaign_index)).toEqual([0, 1, 2]);
    expect(jobs[0]!.name).toBe("Riyadh IT · Centre");
  });

  it("applies the strategy preset and the shared keywords to every job", () => {
    const app = fakeApp();
    const { jobs } = new CampaignService(app.ports).create(request({ strategy: "detailed" }));
    const d = jobs[1]!.data as Record<string, unknown>;
    expect(d.zoom).toBe(16);
    expect(d.depth).toBe(20);
    expect(d.keywords).toBe("IT company\nsoftware company");
    expect(d.lat).toBe("24.900000");
    expect(d.radius).toBe(20_000);
  });

  it("falls back to the standard strategy for an unknown one", () => {
    const app = fakeApp();
    const { jobs } = new CampaignService(app.ports).create(request({ strategy: "turbo" }));
    expect((jobs[0]!.data as Record<string, unknown>).strategy).toBe("standard");
  });

  it("refuses a bad request before starting anything", () => {
    const app = fakeApp();
    const svc = new CampaignService(app.ports);
    const bad: Array<[Partial<CampaignRequest>, RegExp]> = [
      [{ name: "  " }, /name/i],
      [{ keywords: [" ", ""] }, /keyword/i],
      [{ chunks: [] }, /at least one chunk/i],
      [{ chunks: [{ label: "x", lat: 95, lon: 0, radius_m: 1000 }] }, /latitude/i],
      [{ chunks: [{ label: "x", lat: 0, lon: 200, radius_m: 1000 }] }, /longitude/i],
      [{ chunks: [{ label: "x", lat: 0, lon: 0, radius_m: MAX_RADIUS_M + 1 }] }, /radius/i],
      [{ chunks: [{ label: " ", lat: 0, lon: 0, radius_m: 1000 }] }, /label/i],
      [
        {
          chunks: Array.from({ length: MAX_CHUNKS + 1 }, (_, i) => ({
            label: `c${i}`,
            lat: 0,
            lon: 0,
            radius_m: 1000,
          })),
        },
        /at most/i,
      ],
    ];
    for (const [over, message] of bad) expect(() => svc.create(request(over))).toThrow(message);
    expect(app.log).toEqual([]);
  });
});

describe("CampaignService summaries", () => {
  it("groups jobs by campaign and adds up tiles and leads", () => {
    const app = fakeApp();
    const svc = new CampaignService(app.ports);
    const a = svc.create(request({ name: "A" }));
    const b = svc.create(request({ name: "B", chunks: [request().chunks[0]!] }));

    app.set("job-1", "completed", { tilesTotal: 40, tilesDone: 40, places: 100, withEmail: 30 });
    app.set("job-2", "running", { tilesTotal: 60, tilesDone: 10, places: 20, withPhone: 5 });
    app.set("job-3", "queued");

    const list = svc.list();
    expect(list.map((c) => c.name).sort()).toEqual(["A", "B"]);

    const s = svc.get(a.campaignId)!;
    expect(s.jobs).toMatchObject({ total: 3, completed: 1, running: 1, queued: 1 });
    expect(s.tilesTotal).toBe(100);
    expect(s.tilesDone).toBe(50);
    expect(s.leads).toBe(120);
    expect(s.withEmail).toBe(30);
    expect(s.withPhone).toBe(5);
    expect(s.status).toBe("running");
    expect(s.children.map((j) => j.id)).toEqual(["job-1", "job-2", "job-3"]);
    expect(svc.get(b.campaignId)!.jobs.total).toBe(1);
  });

  it("returns null for an unknown campaign", () => {
    expect(new CampaignService(fakeApp().ports).get("nope")).toBeNull();
  });

  it("derives the overall status from the chunks", () => {
    const app = fakeApp();
    const svc = new CampaignService(app.ports);
    const { campaignId } = svc.create(request());
    const status = () => svc.get(campaignId)!.status;

    expect(status()).toBe("running"); // all pending
    for (const id of ["job-1", "job-2", "job-3"]) app.set(id, "completed");
    expect(status()).toBe("completed");
    app.set("job-3", "paused");
    expect(status()).toBe("paused");
    app.set("job-3", "failed");
    expect(status()).toBe("failed");
    app.set("job-3", "cancelled");
    expect(status()).toBe("cancelled");
    app.set("job-3", "interrupted");
    expect(status()).toBe("paused");
  });
});

describe("CampaignService controls", () => {
  it("pauses only chunks that are running or waiting", () => {
    const app = fakeApp();
    const svc = new CampaignService(app.ports);
    const { campaignId } = svc.create(request());
    app.log.length = 0;
    app.set("job-1", "completed");
    app.set("job-2", "running");
    app.set("job-3", "queued");

    expect(svc.pause(campaignId)).toBe(2);
    expect(app.log).toEqual(["pause job-2", "pause job-3"]);
  });

  it("resumes stopped chunks in chunk order and leaves finished ones alone", () => {
    const app = fakeApp();
    const svc = new CampaignService(app.ports);
    const { campaignId } = svc.create(request());
    app.log.length = 0;
    app.set("job-1", "completed");
    app.set("job-2", "paused");
    app.set("job-3", "interrupted");

    expect(svc.resume(campaignId)).toBe(2);
    expect(app.log).toEqual(["resume job-2", "resume job-3"]);
  });

  it("cancels every unfinished chunk but not finished or already cancelled ones", () => {
    const app = fakeApp();
    const svc = new CampaignService(app.ports);
    const { campaignId } = svc.create(request());
    app.log.length = 0;
    app.set("job-1", "completed");
    app.set("job-2", "paused");
    app.set("job-3", "queued");

    expect(svc.cancel(campaignId)).toBe(2);
    expect(app.log).toEqual(["cancel job-2", "cancel job-3"]);
    app.set("job-2", "cancelled");
    app.log.length = 0;
    expect(svc.cancel(campaignId)).toBe(1);
  });

  it("does nothing for an unknown campaign", () => {
    const svc = new CampaignService(fakeApp().ports);
    expect(svc.pause("x")).toBe(0);
    expect(svc.resume("x")).toBe(0);
    expect(svc.cancel("x")).toBe(0);
  });
});

// ─── Areas, merged leads and coverage ───────────────────────────────────────

import { emptyEntry, type Entry } from "./scraper/entry";
import { planChunks } from "./campaign-planner";
import { parseArea } from "./scraper/geometry";
import type { CampaignRecord } from "./store/campaigns";

const square = (w: number, s: number, e: number, n: number) => ({
  type: "Polygon",
  coordinates: [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ],
});

function lead(id: string, lat: number, lon: number, emails: string[] = []): Entry {
  return {
    ...emptyEntry(),
    dataId: `0x1:0x${id}`,
    title: `Place ${id}`,
    latitude: lat,
    longitude: lon,
    emails,
  };
}

function areaApp() {
  const base = fakeApp();
  const records = new Map<string, CampaignRecord>();
  const leadsByJob = new Map<string, Entry[]>();
  const ports: CampaignPorts = {
    ...base.ports,
    store: { put: (r) => void records.set(r.id, r), get: (id) => records.get(id) },
    entries: (jobId) => leadsByJob.get(jobId) ?? [],
    coverage: (jobId) =>
      ({
        "job-1": { tilesPlanned: 40, tilesFinished: 40, tilesUnfinished: 0, tilesAtCap: 2 },
        "job-2": { tilesPlanned: 60, tilesFinished: 45, tilesUnfinished: 15, tilesAtCap: 1 },
      })[jobId] ?? { tilesPlanned: 0, tilesFinished: 0, tilesUnfinished: 0, tilesAtCap: 0 },
  };
  return { ...base, ports, records, leadsByJob };
}

describe("CampaignService.planArea and createFromArea", () => {
  it("previews the chunks for an outline without starting anything", () => {
    const app = areaApp();
    const plan = new CampaignService(app.ports).planArea(square(46.6, 24.6, 46.9, 24.9), {
      targetTiles: 300,
    });
    expect(plan.chunkCount).toBeGreaterThan(1);
    expect(plan.tooMany).toBe(false);
    expect(plan.areaGeoJson.type).toBe("MultiPolygon");
    expect(plan.bounds.minLat).toBeCloseTo(24.6, 2);
    expect(app.log).toEqual([]);
  });

  it("starts one job per planned chunk and saves the outline once", () => {
    const app = areaApp();
    const svc = new CampaignService(app.ports);
    const made = svc.createFromArea({
      name: "Riyadh centre",
      keywords: ["IT company"],
      area: square(46.6, 24.6, 46.9, 24.9),
      targetTiles: 300,
    });
    expect(made.jobs).toHaveLength(made.plan.chunkCount);
    expect(made.jobs.every((j) => j.data.campaign_id === made.campaignId)).toBe(true);
    const saved = app.records.get(made.campaignId)!;
    expect(saved.data.chunk_count).toBe(made.plan.chunkCount);
    expect(saved.data.area_geojson).toBeTruthy();
    expect(svc.areaOf(made.campaignId)).not.toBeNull();
    // The outline is not copied into every chunk job.
    expect(JSON.stringify(made.jobs[0]!.data)).not.toContain("MultiPolygon");
  });

  it("refuses an area that needs too many chunks, and starts nothing", () => {
    const app = areaApp();
    expect(() =>
      new CampaignService(app.ports).createFromArea({
        name: "A whole country",
        keywords: ["x"],
        area: square(40, 20, 50, 30),
        targetTiles: 300,
      })
    ).toThrow(/chunks, more than the 2000 allowed/);
    expect(app.log).toEqual([]);
  });

  it("rejects an outline that is not an area", () => {
    const app = areaApp();
    expect(() =>
      new CampaignService(app.ports).createFromArea({
        name: "Bad",
        keywords: ["x"],
        area: { type: "Point", coordinates: [0, 0] },
      })
    ).toThrow(/Polygon and MultiPolygon/);
  });

  it("matches the planner: same chunks as planChunks gives for the same outline", () => {
    const app = areaApp();
    const area = square(46.6, 24.6, 46.9, 24.9);
    const preview = new CampaignService(app.ports).planArea(area, { targetTiles: 300 });
    const direct = planChunks(parseArea(area), { targetTiles: 300 });
    expect(preview.chunkCount).toBe(direct.chunkCount);
  });
});

describe("CampaignService.mergedLeads", () => {
  function setup() {
    const app = areaApp();
    const svc = new CampaignService(app.ports);
    const made = svc.createFromArea({
      name: "Test",
      keywords: ["x"],
      area: square(46.6, 24.6, 46.9, 24.9),
      targetTiles: 300,
    });
    return { app, svc, id: made.campaignId, jobs: made.jobs };
  }

  it("counts a business found by two chunks once, and keeps the copy with an email", () => {
    const { app, svc, id, jobs } = setup();
    app.leadsByJob.set(jobs[0]!.id, [lead("a", 24.7, 46.7), lead("b", 24.71, 46.71)]);
    app.leadsByJob.set(jobs[1]!.id, [lead("a", 24.7, 46.7, ["hi@a.ae"]), lead("c", 24.72, 46.72)]);

    const merged = svc.mergedLeads(id);
    expect(merged.leads.map((l) => l.entry.title).sort()).toEqual([
      "Place a",
      "Place b",
      "Place c",
    ]);
    expect(merged.duplicatesRemoved).toBe(1);
    expect(merged.leads.find((l) => l.entry.title === "Place a")!.entry.emails).toEqual([
      "hi@a.ae",
    ]);
    expect(merged.areaChecked).toBe(true);
  });

  it("leaves out leads that lie outside the outline, unless asked not to", () => {
    const { app, svc, id, jobs } = setup();
    app.leadsByJob.set(jobs[0]!.id, [lead("in", 24.7, 46.7), lead("out", 25.5, 47.5)]);
    const inside = svc.mergedLeads(id);
    expect(inside.leads.map((l) => l.entry.title)).toEqual(["Place in"]);
    expect(inside.outsideArea).toBe(1);
    expect(svc.mergedLeads(id, { insideOnly: false }).leads).toHaveLength(2);
  });

  it("labels each lead with the chunk that found it first", () => {
    const { app, svc, id, jobs } = setup();
    app.leadsByJob.set(jobs[0]!.id, [lead("a", 24.7, 46.7)]);
    app.leadsByJob.set(jobs[1]!.id, [lead("a", 24.7, 46.7), lead("b", 24.72, 46.72)]);
    const byTitle = Object.fromEntries(
      svc.mergedLeads(id).leads.map((l) => [l.entry.title, l.chunk])
    );
    expect(byTitle["Place a"]).toBe(jobs[0]!.data.campaign_chunk);
    expect(byTitle["Place b"]).toBe(jobs[1]!.data.campaign_chunk);
  });

  it("works for a campaign with no outline: nothing is filtered", () => {
    const app = areaApp();
    const svc = new CampaignService(app.ports);
    const { campaignId, jobs } = svc.create(request());
    app.leadsByJob.set(jobs[0]!.id, [lead("far", 80, 10)]);
    const merged = svc.mergedLeads(campaignId);
    expect(merged.areaChecked).toBe(false);
    expect(merged.leads).toHaveLength(1);
  });
});

describe("CampaignService.coverage", () => {
  it("adds up tiles across chunks and flags what is unfinished or at the cap", () => {
    const app = areaApp();
    const svc = new CampaignService(app.ports);
    const { campaignId } = svc.create(request());
    app.set("job-1", "completed");
    app.set("job-2", "paused");
    app.set("job-3", "queued");

    const c = svc.coverage(campaignId)!;
    expect(c.tilesPlanned).toBe(100);
    expect(c.tilesFinished).toBe(85);
    expect(c.tilesUnfinished).toBe(15);
    expect(c.tilesAtCap).toBe(3);
    expect(c.percentFinished).toBe(85);
    expect(c.complete).toBe(false);
    expect(c.chunks.map((x) => x.status)).toEqual(["completed", "paused", "queued"]);
  });

  it("is complete only when every chunk finished with no unfinished tile", () => {
    const app = areaApp();
    const svc = new CampaignService(app.ports);
    const { campaignId } = svc.create(request({ chunks: [request().chunks[0]!] }));
    app.set("job-1", "completed");
    expect(svc.coverage(campaignId)!.complete).toBe(true);
  });

  it("is null for an unknown campaign", () => {
    expect(new CampaignService(areaApp().ports).coverage("nope")).toBeNull();
  });
});

// ─── Grouping existing jobs ─────────────────────────────────────────────────

describe("CampaignService.group and ungroup", () => {
  function groupApp() {
    const jobs: JobRecord[] = ["a", "b", "c"].map((id, i) => ({
      id,
      name: `Cafes in ${id.toUpperCase()}`,
      date: new Date(2026, 0, 1, 0, 0, i).toISOString(),
      status: "completed",
      data: { keywords: i === 2 ? ["bakery"] : ["cafe", "coffee"], strategy: "quick" },
    }));
    const records = new Map<string, CampaignRecord>();
    const calls: string[] = [];
    const ports: CampaignPorts = {
      jobs: {
        all: () => jobs,
        get: (id) => jobs.find((j) => j.id === id),
        patch: (id, data) => {
          const job = jobs.find((j) => j.id === id)!;
          job.data = { ...job.data, ...data };
          // Like the real store: a field set to undefined disappears.
          job.data = JSON.parse(JSON.stringify(job.data)) as JobData;
        },
      },
      summary: () => null,
      start: () => {
        throw new Error("grouping must not start jobs");
      },
      pause: (id) => void calls.push(`pause ${id}`),
      resume: (id) => (calls.push(`resume ${id}`), true),
      cancel: (id) => void calls.push(`cancel ${id}`),
      store: {
        put: (r) => void records.set(r.id, r),
        get: (id) => records.get(id),
        delete: (id) => void records.delete(id),
      },
    };
    return { svc: new CampaignService(ports), jobs, records, calls };
  }

  it("gives the jobs a shared campaign id, a chunk name and a position, and starts nothing", () => {
    const { svc, jobs, records } = groupApp();
    const { campaignId } = svc.group(["b", "a"], "  Dubai cafes ");

    expect(jobs[0]!.data).toMatchObject({
      campaign_id: campaignId,
      campaign_name: "Dubai cafes",
      campaign_chunk: "Cafes in A",
      campaign_index: 1,
    });
    expect(jobs[1]!.data.campaign_index).toBe(0); // the order they were chosen in
    expect(jobs[2]!.data.campaign_id).toBeUndefined(); // c was not chosen
    expect(records.get(campaignId)!.data).toMatchObject({
      chunk_count: 2,
      keywords: ["cafe", "coffee"],
    });
    expect(records.get(campaignId)!.data.area_geojson).toBeUndefined();
  });

  it("the grouped jobs then show up as one campaign that can be paused together", () => {
    const { svc, jobs, calls } = groupApp();
    const { campaignId } = svc.group(["a", "b", "c"], "All");
    jobs[0]!.status = "running";
    jobs[1]!.status = "queued";

    expect(svc.list().map((c) => [c.name, c.jobs.total])).toEqual([["All", 3]]);
    expect(svc.get(campaignId)!.children.map((j) => j.id)).toEqual(["a", "b", "c"]);
    expect(svc.pause(campaignId)).toBe(2);
    expect(calls).toEqual(["pause a", "pause b"]);
    // The keywords of every job are kept for the campaign record.
  });

  it("refuses a name that is empty, fewer than two jobs, an unknown job, or a job already grouped", () => {
    const { svc, records } = groupApp();
    expect(() => svc.group(["a", "b"], "   ")).toThrow(/name/i);
    expect(() => svc.group(["a"], "X")).toThrow(/at least two/i);
    expect(() => svc.group(["a", "a"], "X")).toThrow(/at least two/i); // duplicates count once
    expect(() => svc.group(["a", "zzz"], "X")).toThrow(/zzz.*not found/i);
    expect(records.size).toBe(0);

    svc.group(["a", "b"], "First");
    expect(() => svc.group(["b", "c"], "Second")).toThrow(/already belongs to a campaign/i);
  });

  it("is all or nothing: a bad job in the list changes none of them", () => {
    const { svc, jobs } = groupApp();
    expect(() => svc.group(["a", "b", "zzz"], "X")).toThrow();
    expect(jobs.every((j) => j.data.campaign_id === undefined)).toBe(true);
  });

  it("ungroup removes the campaign fields, keeps the jobs, and deletes the saved record", () => {
    const { svc, jobs, records } = groupApp();
    const { campaignId } = svc.group(["a", "b"], "Temp");
    expect(svc.ungroup(campaignId)).toBe(2);

    for (const j of jobs.slice(0, 2)) {
      expect(j.data.campaign_id).toBeUndefined();
      expect(j.data.campaign_name).toBeUndefined();
      expect(j.data.keywords).toBeDefined(); // the job's own data is untouched
    }
    expect(records.size).toBe(0);
    expect(svc.list()).toEqual([]);
    expect(svc.ungroup(campaignId)).toBe(0); // nothing left to ungroup

    // The same jobs can be grouped again afterwards.
    expect(() => svc.group(["a", "b"], "Again")).not.toThrow();
  });

  it("explains when the app cannot group", () => {
    const app = areaApp(); // its jobs port has no get/patch
    expect(() => new CampaignService(app.ports).group(["x", "y"], "N")).toThrow(/not available/i);
  });
});
