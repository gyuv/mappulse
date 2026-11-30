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
