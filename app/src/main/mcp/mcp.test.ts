import fs from "fs";
import os from "os";
import path from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { emptyEntry, type Entry } from "../scraper/entry";
import type { JobRecord } from "../store/jobs";
import { ScanStore } from "../store/scan-store";
import { startMcpHttpServer } from "./http-server";
import { createMcpServer, type McpBackend } from "./tools";

let nativeAvailable = true;
try {
  new ScanStore(":memory:").close();
} catch {
  nativeAvailable = false;
}

const JOB: JobRecord = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Cafes Dubai",
  date: "2026-11-27T10:00:00.000Z",
  status: "completed",
  data: { keywords: ["cafe"], lat: "25.08", lon: "55.14", radius: 2000, strategy: "quick" },
};

function entry(i: number, over: Partial<Entry> = {}): Entry {
  return {
    ...emptyEntry(),
    dataId: `0x1:0x${i}`,
    title: `Cafe ${i}`,
    category: i % 2 ? "Cafe" : "Bakery",
    latitude: 25,
    longitude: 55,
    reviewRating: 3 + (i % 3),
    reviewCount: i * 5,
    webSite: i % 3 ? `https://cafe${i}.ae` : "",
    ...over,
  };
}

function backend(store: ScanStore, extra: Partial<McpBackend> = {}): McpBackend {
  return {
    jobs: { all: () => [JOB], get: (id) => (id === JOB.id ? JOB : undefined) },
    places: store,
    exportDir: fs.mkdtempSync(path.join(os.tmpdir(), "mcp-exp-")),
    exporterConfig: () => ({}),
    version: "test",
    ...extra,
  };
}

async function connect(b: McpBackend): Promise<Client> {
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await createMcpServer(b).connect(serverT);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientT);
  return client;
}

function parse(res: unknown): Record<string, unknown> {
  const r = res as { content: Array<{ text: string }>; isError?: boolean };
  if (r.isError) throw new Error(r.content[0]!.text);
  return JSON.parse(r.content[0]!.text) as Record<string, unknown>;
}

describe.skipIf(!nativeAvailable)("MCP tools", () => {
  let store: ScanStore;
  beforeEach(() => {
    store = new ScanStore(":memory:");
    for (let i = 1; i <= 12; i++) {
      const e = entry(i);
      store.addPlace(JOB.id, "cafe", e);
      if (i <= 4) store.completePlace(JOB.id, { ...e, emails: [`a${i}@cafe${i}.ae`] });
    }
  });
  afterEach(() => store.close());

  it("read-only server exposes no control tools", async () => {
    const client = await connect(backend(store));
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["export_leads", "get_job", "list_jobs", "list_plugins", "query_leads"]);
  });

  it("lists jobs with lead counts and reports progress", async () => {
    const client = await connect(backend(store));
    const jobs = parse(await client.callTool({ name: "list_jobs", arguments: {} })).jobs as Array<
      Record<string, unknown>
    >;
    expect(jobs[0]).toMatchObject({
      id: JOB.id,
      leads: 12,
      withEmail: 4,
      center: { lat: 25.08, lon: 55.14 },
    });
    const job = parse(await client.callTool({ name: "get_job", arguments: { job_id: JOB.id } }));
    expect(job.topCategories).toEqual([
      { category: "Bakery", count: 6 },
      { category: "Cafe", count: 6 },
    ]);
  });

  it("filters, sorts and pages leads in SQL", async () => {
    const client = await connect(backend(store));
    const withEmail = parse(
      await client.callTool({ name: "query_leads", arguments: { job_id: JOB.id, has_email: true } })
    );
    expect(withEmail.total).toBe(4);
    const leads = withEmail.leads as Array<Record<string, unknown>>;
    expect(leads[0]).toHaveProperty("emails");
    expect(leads[0]).not.toHaveProperty("userReviews");

    const top = parse(
      await client.callTool({
        name: "query_leads",
        arguments: { category: "bakery", has_website: true, sort: "rating", limit: 2 },
      })
    );
    expect(top.total).toBe(4); // bakeries 2,4,8,10 have websites (6 and 12 don't)
    expect(top.returned).toBe(2);
    expect(top.nextOffset).toBe(2);
    const ratings = (top.leads as Array<{ rating: number }>).map((l) => l.rating);
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));

    const few = parse(
      await client.callTool({ name: "query_leads", arguments: { max_reviews: 10 } })
    );
    expect(few.total).toBe(2);
  });

  it("returns errors as tool errors, not protocol failures", async () => {
    const client = await connect(backend(store));
    const res = (await client.callTool({ name: "get_job", arguments: { job_id: "nope" } })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).toMatch(/list_jobs/);
  });

  it("exports a job to a file in the exports folder", async () => {
    const b = backend(store);
    const client = await connect(b);
    const r = parse(
      await client.callTool({
        name: "export_leads",
        arguments: { job_id: JOB.id, exporter: "ndjson" },
      })
    );
    expect(r.exported).toBe(12);
    expect(String(r.location).startsWith(b.exportDir)).toBe(true);
    expect(fs.readFileSync(String(r.location), "utf-8").trim().split("\n")).toHaveLength(12);
  });

  it("start_scan geocodes a place name and maps the strategy preset", async () => {
    const started: Array<Record<string, unknown>> = [];
    const client = await connect(
      backend(store, {
        geocode: async () => ({ lat: 25.0805, lon: 55.1403, label: "Dubai Marina" }),
        control: {
          start: (r) => {
            started.push(r);
            return { ...JOB, id: "22222222-2222-4222-8222-222222222222", name: String(r.name) };
          },
          pause: () => {},
          resume: () => true,
          cancel: () => {},
        },
      })
    );
    const r = parse(
      await client.callTool({
        name: "start_scan",
        arguments: {
          keywords: ["dentist", "dental clinic"],
          location: "Dubai Marina",
          strategy: "detailed",
        },
      })
    );
    expect(r).toMatchObject({
      jobId: "22222222-2222-4222-8222-222222222222",
      centre: "Dubai Marina",
    });
    expect(started[0]).toMatchObject({
      keywords: "dentist\ndental clinic",
      lat: "25.080500",
      zoom: 16,
      depth: 20,
      fast_mode: false,
      radius: 2000,
      max_time: "30m",
    });
  });
});

describe.skipIf(!nativeAvailable)("MCP HTTP server", () => {
  it("rejects missing or wrong bearer tokens, then serves tools", async () => {
    const store = new ScanStore(":memory:");
    const port = 20000 + Math.floor(Math.random() * 20000);
    const handle = await startMcpHttpServer(() => backend(store), { port, token: "tok-123" });
    try {
      const post = (headers: Record<string, string>) =>
        fetch(handle.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            ...headers,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        });
      expect((await post({})).status).toBe(401);
      expect((await post({ Authorization: "Bearer wrong-token" })).status).toBe(401);

      const client = new Client({ name: "http-test", version: "1" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(handle.url), {
          requestInit: { headers: { Authorization: "Bearer tok-123" } },
        })
      );
      const tools = await client.listTools();
      expect(tools.tools.map((t) => t.name)).toContain("query_leads");
      await client.close();
    } finally {
      await handle.close();
      store.close();
    }
  });
});

// ─── Campaign tools: no SQLite needed, so these always run ──────────────────

describe("MCP campaign tools", () => {
  const fakePlaces: McpBackend["places"] = {
    summary: () => ({
      tilesTotal: 36,
      tilesDone: 12,
      tilesFailed: 0,
      places: 40,
      placesDone: 30,
      withEmail: 10,
      withPhone: 25,
    }),
    places: () => [],
    queryPlaces: () => ({ total: 0, entries: [] }),
    categoryCounts: () => [],
  };

  const child = (id: string, chunk: string, index: number): JobRecord => ({
    id,
    name: `Riyadh IT · ${chunk}`,
    date: "2026-11-28T10:00:00.000Z",
    status: "running",
    data: {
      keywords: ["IT company"],
      campaign_id: "camp-1",
      campaign_name: "Riyadh IT",
      campaign_chunk: chunk,
      campaign_index: index,
    },
  });

  const summary = {
    id: "camp-1",
    name: "Riyadh IT",
    created: "2026-11-28T10:00:00.000Z",
    status: "running" as const,
    jobs: { total: 2, running: 1, queued: 1 },
    tilesTotal: 72,
    tilesDone: 12,
    leads: 40,
    withEmail: 10,
    withPhone: 25,
  };

  function campaignBackend(extra: Partial<McpBackend> = {}): McpBackend {
    const children = [child("job-a", "Centre", 0), child("job-b", "North", 1)];
    return {
      jobs: { all: () => children, get: (id) => children.find((j) => j.id === id) },
      places: fakePlaces,
      exportDir: os.tmpdir(),
      exporterConfig: () => ({}),
      version: "test",
      campaigns: {
        list: () => [summary],
        get: (id) => (id === "camp-1" ? { ...summary, children } : null),
      },
      ...extra,
    };
  }

  it("a read-only server can list and read campaigns but not start or stop them", async () => {
    const client = await connect(campaignBackend());
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("list_campaigns");
    expect(names).toContain("get_campaign");
    expect(names).not.toContain("start_campaign");
    expect(names).not.toContain("pause_campaign");

    const list = parse(await client.callTool({ name: "list_campaigns", arguments: {} }));
    expect(list).toBeInstanceOf(Array);
    expect((list as unknown as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: "camp-1",
      leads: 40,
      tiles: { total: 72, done: 12 },
    });
  });

  it("get_campaign shows every chunk with its job id and progress", async () => {
    const client = await connect(campaignBackend());
    const c = parse(
      await client.callTool({ name: "get_campaign", arguments: { campaign_id: "camp-1" } })
    );
    const chunks = c.chunks as Array<Record<string, unknown>>;
    expect(chunks.map((x) => [x.id, x.chunk])).toEqual([
      ["job-a", "Centre"],
      ["job-b", "North"],
    ]);
    expect(chunks[0]).toMatchObject({ leads: 40, tiles: { total: 36, done: 12, failed: 0 } });
  });

  it("an unknown campaign is a tool error", async () => {
    const client = await connect(campaignBackend());
    await expect(
      client.callTool({ name: "get_campaign", arguments: { campaign_id: "nope" } }).then(parse)
    ).rejects.toThrow(/No campaign with id nope/);
  });

  it("start, pause, resume and cancel campaign appear only when control is allowed", async () => {
    const calls: string[] = [];
    const client = await connect(
      campaignBackend({
        control: {
          start: () => child("x", "x", 0),
          pause: () => {},
          resume: () => true,
          cancel: () => {},
          campaign: {
            start: (req) => {
              calls.push(`start ${req.name} ${req.chunks.length} ${req.strategy}`);
              return { campaignId: "camp-9", jobs: [child("job-1", "Centre", 0)] };
            },
            pause: (id) => (calls.push(`pause ${id}`), 2),
            resume: (id) => (calls.push(`resume ${id}`), 1),
            cancel: (id) => (calls.push(`cancel ${id}`), 3),
          },
        },
      })
    );
    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const n of ["start_campaign", "pause_campaign", "resume_campaign", "cancel_campaign"])
      expect(names).toContain(n);

    const started = parse(
      await client.callTool({
        name: "start_campaign",
        arguments: {
          name: "Riyadh IT",
          keywords: ["IT company"],
          chunks: [{ label: "Centre", lat: 24.71, lon: 46.67, radius_m: 20000 }],
        },
      })
    );
    expect(started).toMatchObject({ campaignId: "camp-9", chunks: 1, status: "started" });
    expect(calls).toEqual(["start Riyadh IT 1 standard"]);

    const paused = parse(
      await client.callTool({ name: "pause_campaign", arguments: { campaign_id: "camp-1" } })
    );
    expect(paused).toMatchObject({ campaignId: "camp-1", chunksAffected: 2 });
    expect(calls).toContain("pause camp-1");
  });

  it("start_campaign rejects a chunk outside the allowed radius", async () => {
    const client = await connect(
      campaignBackend({
        control: {
          start: () => child("x", "x", 0),
          pause: () => {},
          resume: () => true,
          cancel: () => {},
          campaign: {
            start: () => ({ campaignId: "c", jobs: [] }),
            pause: () => 0,
            resume: () => 0,
            cancel: () => 0,
          },
        },
      })
    );
    const res = await client.callTool({
      name: "start_campaign",
      arguments: {
        name: "Too big",
        keywords: ["x"],
        chunks: [{ label: "Huge", lat: 24, lon: 46, radius_m: 90000 }],
      },
    });
    expect((res as { isError?: boolean }).isError).toBe(true);
  });
});

// ─── Campaigns from a place name ────────────────────────────────────────────

describe("MCP campaigns from a place name", () => {
  const outline = {
    label: "Riyadh, Saudi Arabia",
    kind: "boundary / administrative",
    areaKm2: 900,
    geojson: {
      type: "Polygon",
      coordinates: [
        [
          [46.6, 24.6],
          [46.9, 24.6],
          [46.9, 24.9],
          [46.6, 24.9],
          [46.6, 24.6],
        ],
      ],
    },
  };
  const noPlaces: McpBackend["places"] = {
    summary: () => ({
      tilesTotal: 0,
      tilesDone: 0,
      tilesFailed: 0,
      places: 0,
      placesDone: 0,
      withEmail: 0,
      withPhone: 0,
    }),
    places: () => [],
    queryPlaces: () => ({ total: 0, entries: [] }),
    categoryCounts: () => [],
  };
  const plan = {
    strategy: "standard" as const,
    areaKm2: 900,
    radiusM: 9000,
    chunkCount: 9,
    chunks: [],
    tooMany: false,
    totalTiles: 3600,
    estimatedMinutes: 120,
    warnings: [] as string[],
  };

  function backend2(calls: string[], over: Partial<McpBackend> = {}): McpBackend {
    return {
      jobs: { all: () => [], get: () => undefined },
      places: noPlaces,
      exportDir: os.tmpdir(),
      exporterConfig: () => ({}),
      version: "test",
      boundary: async (q) =>
        q === "nowhere" ? [] : [outline, { ...outline, label: "Riyadh Province" }],
      campaigns: {
        list: () => [],
        get: (id) => (id === "camp-1" ? ({ id } as never) : null),
        coverage: (id) =>
          id === "camp-1"
            ? {
                tilesPlanned: 100,
                tilesFinished: 90,
                tilesUnfinished: 10,
                tilesAtCap: 4,
                percentFinished: 90,
                complete: false,
                chunks: [],
              }
            : null,
        plan: (_area, opts) => (calls.push(`plan ${opts.strategy} ${opts.targetTiles}`), plan),
        exportCsv: (id, p) => (
          calls.push(`export ${id} ${p ?? "default"}`),
          { path: p ?? "/tmp/x.csv", count: 12, duplicatesRemoved: 3, outsideArea: 2 }
        ),
      },
      control: {
        start: () => ({}) as never,
        pause: () => {},
        resume: () => true,
        cancel: () => {},
        campaign: {
          start: () => ({ campaignId: "c-chunks", jobs: [] }),
          startFromArea: (r) => (
            calls.push(`area ${r.name} ${r.targetTiles}`),
            { campaignId: "c-area", jobs: [], plan }
          ),
          pause: () => 0,
          resume: () => 0,
          cancel: () => 0,
        },
      },
      ...over,
    };
  }

  it("plan_campaign looks up the place, plans it and offers alternatives", async () => {
    const calls: string[] = [];
    const client = await connect(backend2(calls));
    const r = parse(
      await client.callTool({
        name: "plan_campaign",
        arguments: { place: "Riyadh", target_tiles_per_chunk: 300 },
      })
    );
    expect(r.area).toMatchObject({ label: "Riyadh, Saudi Arabia", areaKm2: 900 });
    expect(r.plan).toMatchObject({
      chunks: 9,
      chunkRadiusKm: 9,
      tileSearches: 3600,
      estimatedHours: 2,
    });
    expect((r.alternatives as unknown[]).length).toBe(2);
    expect(calls).toEqual(["plan standard 300"]);
  });

  it("plan_campaign explains a place it cannot find or a pick out of range", async () => {
    const client = await connect(backend2([]));
    await expect(
      client.callTool({ name: "plan_campaign", arguments: { place: "nowhere" } }).then(parse)
    ).rejects.toThrow(/No outline found/);
    await expect(
      client
        .callTool({ name: "plan_campaign", arguments: { place: "Riyadh", pick: 5 } })
        .then(parse)
    ).rejects.toThrow(/Pick must be 0 to 1/);
  });

  it("start_campaign takes a place name, or chunks, but not both or neither", async () => {
    const calls: string[] = [];
    const client = await connect(backend2(calls));
    const byPlace = parse(
      await client.callTool({
        name: "start_campaign",
        arguments: { name: "Riyadh IT", keywords: ["IT company"], place: "Riyadh" },
      })
    );
    expect(byPlace).toMatchObject({ campaignId: "c-area", chunks: 0, tileSearches: 3600 });
    expect(calls).toContain("area Riyadh IT 400");

    const byChunks = parse(
      await client.callTool({
        name: "start_campaign",
        arguments: {
          name: "x",
          keywords: ["k"],
          chunks: [{ label: "A", lat: 24, lon: 46, radius_m: 5000 }],
        },
      })
    );
    expect(byChunks.campaignId).toBe("c-chunks");

    for (const args of [
      { name: "x", keywords: ["k"] },
      {
        name: "x",
        keywords: ["k"],
        place: "Riyadh",
        chunks: [{ label: "A", lat: 24, lon: 46, radius_m: 5000 }],
      },
    ])
      await expect(
        client.callTool({ name: "start_campaign", arguments: args }).then(parse)
      ).rejects.toThrow(/either place or chunks/);
  });

  it("campaign_coverage and export_campaign report on a known campaign and refuse an unknown one", async () => {
    const calls: string[] = [];
    const client = await connect(backend2(calls));
    const cov = parse(
      await client.callTool({ name: "campaign_coverage", arguments: { campaign_id: "camp-1" } })
    );
    expect(cov).toMatchObject({ percentFinished: 90, tilesAtCap: 4, complete: false });

    const exp = parse(
      await client.callTool({ name: "export_campaign", arguments: { campaign_id: "camp-1" } })
    );
    expect(exp).toMatchObject({ count: 12, duplicatesRemoved: 3, outsideArea: 2 });

    await expect(
      client.callTool({ name: "campaign_coverage", arguments: { campaign_id: "nope" } }).then(parse)
    ).rejects.toThrow(/No campaign with id nope/);
    await expect(
      client.callTool({ name: "export_campaign", arguments: { campaign_id: "nope" } }).then(parse)
    ).rejects.toThrow(/No campaign with id nope/);
  });
});
