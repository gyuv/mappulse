/**
 * MCP tools: the app as a lead source for AI agents (Claude Desktop, Claude
 * Code, Cursor, …). The same tool set is served over HTTP from the running
 * app (full control) and over stdio by `mcp-cli` (read and export only, since
 * a scan needs the app's engine running).
 *
 * Results are compact Lead objects, never the full Entry: reviews, images
 * and popular-times blobs would flood an agent's context for no benefit.
 */
import path from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { leadSource, runExport } from "../plugins/export-runner";
import { toLead } from "../plugins/lead";
import { getExporter, listPlugins } from "../plugins/registry";
import type { ExporterConfig } from "../plugins/types";
import type {
  AreaCampaignRequest,
  CampaignCoverage,
  CampaignRequest,
  CampaignSummary,
} from "../campaign-service";
import type { ChunkPlan } from "../campaign-planner";
import { STRATEGIES, STRATEGY_ORDER, type Strategy } from "../scraper/strategy";
import type { JobRecord } from "../store/jobs";
import type { JobSummary, PlaceQuery } from "../store/scan-store";
import type { Entry } from "../scraper/entry";

export interface McpBackend {
  jobs: { all(): JobRecord[]; get(id: string): JobRecord | undefined };
  places: {
    summary(jobId: string): JobSummary;
    places(jobId: string, opts: { limit?: number; offset?: number }): Entry[];
    queryPlaces(q: PlaceQuery): { total: number; entries: Entry[] };
    categoryCounts(jobId: string, limit?: number): Array<{ category: string; count: number }>;
  };
  /** Where file exports go when the agent gives no path. */
  exportDir: string;
  exporterConfig(id: string): ExporterConfig;
  /** Look up the outlines of a place by name (OpenStreetMap). Injected so tests stay offline. */
  boundary?(
    query: string
  ): Promise<Array<{ label: string; geojson: unknown; areaKm2: number; kind: string }>>;
  /** Campaigns (one big area scanned as several jobs); read-only view. */
  campaigns?: {
    list(): CampaignSummary[];
    get(id: string): (CampaignSummary & { children: JobRecord[] }) | null;
    coverage(id: string): CampaignCoverage | null;
    /** Plan the chunks for an outline without starting anything. */
    plan(area: unknown, opts: { strategy?: string; targetTiles?: number }): ChunkPlan;
    /** Write the merged, de-duplicated leads to a CSV; returns the path and counts. */
    exportCsv(
      id: string,
      filePath?: string
    ): { path: string; count: number; duplicatesRemoved: number; outsideArea: number };
  };
  /** Present only when the app is running and control is allowed. */
  control?: {
    start(request: Record<string, unknown>): JobRecord;
    pause(id: string): void;
    resume(id: string): boolean;
    cancel(id: string): void;
    campaign?: {
      start(request: CampaignRequest): { campaignId: string; jobs: JobRecord[] };
      startFromArea(req: AreaCampaignRequest): {
        campaignId: string;
        jobs: JobRecord[];
        plan: ChunkPlan;
      };
      pause(id: string): number;
      resume(id: string): number;
      cancel(id: string): number;
    };
  };
  /** Resolve "Dubai Marina" → coordinates. Injected so tests stay offline. */
  geocode?(query: string): Promise<{ lat: number; lon: number; label: string } | null>;
  version: string;
}

const json = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

const fail = (message: string) => ({
  content: [{ type: "text" as const, text: message }],
  isError: true,
});

function jobView(job: JobRecord, summary: JobSummary | null) {
  const d = job.data;
  return {
    id: job.id,
    name: job.name,
    created: job.date,
    status: job.status,
    keywords: d.keywords ?? [],
    center: d.lat && d.lon ? { lat: Number(d.lat), lon: Number(d.lon) } : null,
    radiusM: d.radius ?? null,
    strategy: d.strategy ?? null,
    failureReason: d.failure_reason ?? null,
    resumeAt: d.resume_at ?? null,
    ...(summary
      ? {
          leads: summary.places,
          enriched: summary.placesDone,
          withEmail: summary.withEmail,
          withPhone: summary.withPhone,
          tiles: {
            total: summary.tilesTotal,
            done: summary.tilesDone,
            failed: summary.tilesFailed,
          },
        }
      : {}),
  };
}

/** Free OpenStreetMap geocoder (same one the map's search box uses). */
export async function nominatimGeocode(
  query: string
): Promise<{ lat: number; lon: number; label: string } | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "GoogleMapsLeadsScraper-desktop/1.0", Accept: "application/json" },
  });
  if (!res.ok) return null;
  const rows = (await res.json()) as Array<{ lat: string; lon: string; display_name: string }>;
  const r = rows[0];
  return r ? { lat: Number(r.lat), lon: Number(r.lon), label: r.display_name } : null;
}

export function createMcpServer(b: McpBackend): McpServer {
  const server = new McpServer(
    { name: "google-maps-leads-scraper", version: b.version },
    {
      instructions:
        "Lead lists scraped from Google Maps by the user's desktop app. Use list_jobs to see scans, " +
        "query_leads to filter leads (has_email, min_rating, category, text), export_leads to send them " +
        "to CSV/JSON/Google Sheets/HubSpot/webhook. start_scan runs a new scan when the app is open; scans " +
        "take minutes — poll get_job for progress instead of waiting. For a large area (a city or province) " +
        "use a campaign: start_campaign splits it into chunks that run as separate scans, one after " +
        "another, and get_campaign shows all of them together.",
    }
  );

  const requireJob = (id: string) => {
    const job = b.jobs.get(id);
    if (!job) throw new Error(`No job with id ${id}. Call list_jobs to see job ids.`);
    return job;
  };
  const guard =
    <A>(fn: (a: A) => Promise<ReturnType<typeof json>> | ReturnType<typeof json>) =>
    async (a: A) => {
      try {
        return await fn(a);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    };

  server.registerTool(
    "list_jobs",
    {
      title: "List scans",
      description: "Scans (jobs) newest first, with status and lead counts.",
      inputSchema: {
        status: z
          .enum(["pending", "running", "paused", "completed", "failed", "cancelled", "interrupted"])
          .optional()
          .describe("Only jobs in this state"),
        limit: z.number().int().min(1).max(200).default(25),
      },
      annotations: { readOnlyHint: true },
    },
    guard(({ status, limit }) => {
      const jobs = b.jobs
        .all()
        .filter((j) => !status || j.status === status)
        .slice(0, limit)
        .map((j) => jobView(j, b.places.summary(j.id)));
      return json({ jobs });
    })
  );

  server.registerTool(
    "get_job",
    {
      title: "Scan details and progress",
      description:
        "One scan's configuration, status, progress (tiles, leads, emails) and top lead categories.",
      inputSchema: { job_id: z.string().describe("Job id from list_jobs") },
      annotations: { readOnlyHint: true },
    },
    guard(({ job_id }) => {
      const job = requireJob(job_id);
      return json({
        ...jobView(job, b.places.summary(job.id)),
        topCategories: b.places.categoryCounts(job.id, 15),
        error: job.data.error ?? null,
      });
    })
  );

  server.registerTool(
    "query_leads",
    {
      title: "Find leads",
      description:
        "Filter leads from one scan or all scans. Returns compact leads: name, category, phone, emails, website, socials, people, rating, reviews, address, coordinates, Google Maps URL.",
      inputSchema: {
        job_id: z.string().optional().describe("Limit to one scan; omit to search every scan"),
        has_email: z.boolean().optional(),
        has_phone: z.boolean().optional(),
        has_website: z.boolean().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        min_reviews: z.number().int().min(0).optional(),
        max_reviews: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("e.g. 20 to find businesses with few reviews"),
        category: z.string().optional().describe("Substring of the category, e.g. 'dentist'"),
        text: z.string().optional().describe("Substring of name, address or website"),
        keyword: z.string().optional().describe("The search keyword the lead was found with"),
        sort: z.enum(["found", "rating", "reviews"]).default("found"),
        limit: z.number().int().min(1).max(200).default(50),
        offset: z.number().int().min(0).default(0),
      },
      annotations: { readOnlyHint: true },
    },
    guard((a) => {
      if (a.job_id) requireJob(a.job_id);
      const { total, entries } = b.places.queryPlaces({
        jobId: a.job_id,
        hasEmail: a.has_email,
        hasPhone: a.has_phone,
        hasWebsite: a.has_website,
        minRating: a.min_rating,
        minReviews: a.min_reviews,
        maxReviews: a.max_reviews,
        category: a.category,
        text: a.text,
        keyword: a.keyword,
        sort: a.sort,
        limit: a.limit,
        offset: a.offset,
      });
      return json({
        total,
        returned: entries.length,
        nextOffset: a.offset + entries.length < total ? a.offset + entries.length : null,
        leads: entries.map(toLead),
      });
    })
  );

  server.registerTool(
    "list_plugins",
    {
      title: "Available plugins",
      description:
        "HTTP clients, browser engines and exporters, with availability on this machine. Exporter ids are used by export_leads.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    guard(() =>
      json(
        listPlugins().map((p) => ({
          id: p.id,
          kind: p.kind,
          name: p.name,
          available: p.status.available,
          reason: p.status.reason,
          ...(p.target ? { target: p.target } : {}),
        }))
      )
    )
  );

  server.registerTool(
    "export_leads",
    {
      title: "Export leads",
      description:
        "Export every lead of a scan. File exporters (csv, json, ndjson) write a file; remote exporters (google-sheets, hubspot, webhook) use the configuration saved in the app's Settings → Plugins.",
      inputSchema: {
        job_id: z.string(),
        exporter: z
          .string()
          .describe("Exporter id: csv, json, ndjson, google-sheets, hubspot, webhook"),
        file_path: z
          .string()
          .optional()
          .describe("Absolute path for file exporters; defaults to the app's exports folder"),
      },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    guard(async ({ job_id, exporter, file_path }) => {
      const job = requireJob(job_id);
      const ex = getExporter(exporter);
      if (!ex) throw new Error(`Unknown exporter "${exporter}". Call list_plugins.`);
      let filePath: string | undefined;
      if (ex.target === "file") {
        if (file_path && !path.isAbsolute(file_path))
          throw new Error("file_path must be an absolute path.");
        filePath =
          file_path ??
          path.join(
            b.exportDir,
            `${job.name.replace(/[^\w.-]+/g, "_").slice(0, 60) || "leads"}-${job.id.slice(0, 8)}.${ex.fileExtension}`
          );
        const fs = await import("fs");
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
      }
      const result = await runExport(exporter, leadSource(b.places, job.id, job.name), {
        config: b.exporterConfig(exporter),
        filePath,
      });
      return json(result);
    })
  );

  if (b.campaigns) {
    const campaigns = b.campaigns;
    const campaignView = (c: CampaignSummary) => ({
      id: c.id,
      name: c.name,
      created: c.created,
      status: c.status,
      jobs: c.jobs,
      tiles: { total: c.tilesTotal, done: c.tilesDone },
      leads: c.leads,
      withEmail: c.withEmail,
      withPhone: c.withPhone,
    });
    server.registerTool(
      "list_campaigns",
      {
        title: "List campaigns",
        description:
          "Campaigns (one big area scanned as several jobs), newest first, with combined progress.",
        inputSchema: {},
        annotations: { readOnlyHint: true },
      },
      guard(() => json(campaigns.list().map(campaignView)))
    );
    server.registerTool(
      "get_campaign",
      {
        title: "Get a campaign",
        description:
          "One campaign with every chunk's job: status, tiles and leads. Use the job ids with get_job, query_leads and export_leads.",
        inputSchema: { campaign_id: z.string() },
        annotations: { readOnlyHint: true },
      },
      guard(({ campaign_id }) => {
        const c = campaigns.get(campaign_id);
        if (!c) throw new Error(`No campaign with id ${campaign_id}. Call list_campaigns.`);
        return json({
          ...campaignView(c),
          chunks: c.children.map((j) => ({
            chunk: j.data.campaign_chunk ?? j.name,
            ...jobView(j, b.places.summary(j.id)),
          })),
        });
      })
    );
  }

  if (b.campaigns && b.boundary) {
    const campaigns = b.campaigns;
    const boundary = (query: string) => b.boundary!(query);
    server.registerTool(
      "plan_campaign",
      {
        title: "Plan a campaign for a place",
        description:
          "Look up a place by name (a city, province or district), cover its outline with chunks and report how many chunks, how many tile searches and roughly how long it would take, without starting anything. Use this before start_campaign. If the first match is wrong, set pick to another index from the alternatives.",
        inputSchema: {
          place: z.string().min(2).describe("e.g. 'Riyadh' or 'Al-Kharj, Saudi Arabia'"),
          pick: z.number().int().min(0).max(5).default(0),
          strategy: z.enum(STRATEGY_ORDER as [Strategy, ...Strategy[]]).default("standard"),
          target_tiles_per_chunk: z.number().int().min(20).max(1500).default(400),
        },
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      guard(async (a) => {
        const found = await boundary(a.place);
        const chosen = found[a.pick];
        if (!chosen)
          throw new Error(
            found.length === 0
              ? `No outline found for "${a.place}". Try a more specific name, or pass chunks to start_campaign.`
              : `Pick must be 0 to ${found.length - 1}.`
          );
        const plan = campaigns.plan(chosen.geojson, {
          strategy: a.strategy,
          targetTiles: a.target_tiles_per_chunk,
        });
        return json({
          area: { label: chosen.label, kind: chosen.kind, areaKm2: chosen.areaKm2 },
          alternatives: found.map((f, i) => ({ pick: i, label: f.label, areaKm2: f.areaKm2 })),
          plan: {
            chunks: plan.chunkCount,
            chunkRadiusKm: Number((plan.radiusM / 1000).toFixed(1)),
            tileSearches: plan.totalTiles,
            estimatedHours: Number((plan.estimatedMinutes / 60).toFixed(1)),
            tooMany: plan.tooMany,
            warnings: plan.warnings,
          },
        });
      })
    );
    server.registerTool(
      "campaign_coverage",
      {
        title: "How completely a campaign covered its area",
        description:
          "Tiles planned, finished and unfinished across every chunk, plus the full tiles that were never split finer (businesses may hide there). percentFinished is the share of planned tiles that finished; complete means every chunk finished with no unfinished tile.",
        inputSchema: { campaign_id: z.string() },
        annotations: { readOnlyHint: true },
      },
      guard(({ campaign_id }) => {
        const c = campaigns.coverage(campaign_id);
        if (!c) throw new Error(`No campaign with id ${campaign_id}. Call list_campaigns.`);
        return json(c);
      })
    );
    server.registerTool(
      "export_campaign",
      {
        title: "Export a campaign to one CSV",
        description:
          "Every business found by any chunk, each once, only those inside the area outline, with a campaign_chunk column. Writes a CSV (to the exports folder unless a path is given) and returns its path and counts.",
        inputSchema: { campaign_id: z.string(), path: z.string().optional() },
        annotations: { readOnlyHint: false },
      },
      guard(({ campaign_id, path: out }) => {
        if (!campaigns.get(campaign_id))
          throw new Error(`No campaign with id ${campaign_id}. Call list_campaigns.`);
        return json(campaigns.exportCsv(campaign_id, out));
      })
    );
  }

  if (b.control) {
    const control = b.control;
    server.registerTool(
      "start_scan",
      {
        title: "Start a scan",
        description:
          "Scan an area of Google Maps for businesses matching keywords. Give either `location` (a place name) or lat/lon. Returns the job id immediately; the scan runs in the app for minutes — use get_job to follow progress and query_leads to read results.",
        inputSchema: {
          keywords: z
            .array(z.string().min(1))
            .min(1)
            .max(50)
            .describe("e.g. ['dentist', 'dental clinic']"),
          location: z.string().optional().describe("Place name to centre on, e.g. 'Dubai Marina'"),
          lat: z.number().min(-90).max(90).optional(),
          lon: z.number().min(-180).max(180).optional(),
          radius_m: z.number().min(100).max(50_000).default(2000),
          strategy: z
            .enum(STRATEGY_ORDER as [Strategy, ...Strategy[]])
            .default("standard")
            .describe(STRATEGY_ORDER.map((s) => `${s}: ${STRATEGIES[s].description}`).join("; ")),
          find_emails: z.boolean().default(true).describe("Visit each business website for emails"),
          language: z.string().min(2).max(10).default("en"),
          max_minutes: z
            .number()
            .int()
            .min(3)
            .max(24 * 60)
            .default(30),
          name: z.string().max(200).optional(),
        },
        annotations: { readOnlyHint: false, openWorldHint: true },
      },
      guard(async (a) => {
        let lat = a.lat;
        let lon = a.lon;
        let where = lat != null && lon != null ? `${lat},${lon}` : "";
        if (lat == null || lon == null) {
          if (!a.location) throw new Error("Give a location name or both lat and lon.");
          const g = await (b.geocode ?? nominatimGeocode)(a.location);
          if (!g)
            throw new Error(
              `Could not find "${a.location}". Try a more specific place or lat/lon.`
            );
          ({ lat, lon } = g);
          where = g.label;
        }
        const preset = STRATEGIES[a.strategy];
        const job = control.start({
          name: a.name ?? `${a.keywords[0]} — ${a.location ?? where}`.slice(0, 200),
          keywords: a.keywords.join("\n"),
          lang: a.language,
          zoom: preset.zoom,
          depth: preset.depth,
          fast_mode: preset.fastMode,
          lat: lat.toFixed(6),
          lon: lon.toFixed(6),
          radius: a.radius_m,
          email: a.find_emails,
          strategy: a.strategy,
          max_time: `${a.max_minutes}m`,
        });
        return json({ jobId: job.id, name: job.name, centre: where, status: "started" });
      })
    );

    for (const [name, title, act] of [
      [
        "pause_job",
        "Pause a scan (keeps progress; resume later)",
        (id: string) => control.pause(id),
      ],
      [
        "cancel_job",
        "Stop a scan for good (leads found so far are kept)",
        (id: string) => control.cancel(id),
      ],
      [
        "resume_job",
        "Resume a paused, interrupted or failed scan from its checkpoint",
        (id: string) => {
          if (!control.resume(id))
            throw new Error("This job can't be resumed (running or completed).");
        },
      ],
    ] as const) {
      server.registerTool(
        name,
        {
          title,
          description: title,
          inputSchema: { job_id: z.string() },
          annotations: { readOnlyHint: false, destructiveHint: name === "cancel_job" },
        },
        guard(({ job_id }) => {
          requireJob(job_id);
          act(job_id);
          return json({ jobId: job_id, ok: true });
        })
      );
    }

    const cc = control.campaign;
    if (cc) {
      server.registerTool(
        "start_campaign",
        {
          title: "Start a campaign",
          description:
            "Scan a large area as several chunks that run one after another (the app's 'Scans at once' setting), so a long list does not overload the computer. Give EITHER place (the app looks up the outline and covers it with chunks; run plan_campaign first to see the size) OR chunks (circles you chose: centre + radius up to 50 km, overlap is fine). Returns the campaign id: follow it with get_campaign and campaign_coverage, collect it with export_campaign.",
          inputSchema: {
            name: z.string().min(1).max(150).describe("e.g. 'Riyadh Province IT companies'"),
            keywords: z.array(z.string().min(1)).min(1).max(50),
            place: z.string().min(2).optional(),
            pick: z.number().int().min(0).max(5).default(0),
            target_tiles_per_chunk: z.number().int().min(20).max(1500).default(400),
            chunks: z
              .array(
                z.object({
                  label: z.string().min(1).max(100).describe("e.g. 'Al-Kharj'"),
                  lat: z.number().min(-90).max(90),
                  lon: z.number().min(-180).max(180),
                  radius_m: z.number().min(100).max(50_000),
                })
              )
              .min(1)
              .max(200)
              .optional(),
            strategy: z.enum(STRATEGY_ORDER as [Strategy, ...Strategy[]]).default("standard"),
            language: z.string().min(2).max(10).default("en"),
            find_emails: z.boolean().default(true),
            max_minutes_per_chunk: z
              .number()
              .int()
              .min(3)
              .max(24 * 60)
              .default(120),
          },
          annotations: { readOnlyHint: false, openWorldHint: true },
        },
        guard(async (a) => {
          if (!!a.place === !!a.chunks)
            throw new Error("Give either place or chunks, not both and not neither.");
          const common = {
            name: a.name,
            keywords: a.keywords,
            strategy: a.strategy,
            lang: a.language,
            email: a.find_emails,
            max_minutes: a.max_minutes_per_chunk,
          };
          if (a.chunks) {
            const r = cc.start({ ...common, chunks: a.chunks });
            return json({
              campaignId: r.campaignId,
              chunks: r.jobs.length,
              jobs: r.jobs.map((j) => ({ jobId: j.id, chunk: j.data.campaign_chunk })),
              status: "started",
            });
          }
          if (!b.boundary) throw new Error("Looking up places is not available here; pass chunks.");
          const found = await b.boundary(a.place!);
          const chosen = found[a.pick];
          if (!chosen)
            throw new Error(
              found.length === 0
                ? `No outline found for "${a.place}". Try a more specific name, or pass chunks.`
                : `Pick must be 0 to ${found.length - 1}.`
            );
          const r = cc.startFromArea({
            ...common,
            area: chosen.geojson,
            targetTiles: a.target_tiles_per_chunk,
          });
          return json({
            campaignId: r.campaignId,
            area: { label: chosen.label, areaKm2: chosen.areaKm2 },
            chunks: r.jobs.length,
            tileSearches: r.plan.totalTiles,
            estimatedHours: Number((r.plan.estimatedMinutes / 60).toFixed(1)),
            warnings: r.plan.warnings,
            jobs: r.jobs.map((j) => ({ jobId: j.id, chunk: j.data.campaign_chunk })),
            status: "started",
          });
        })
      );
      for (const [name, title, act] of [
        [
          "pause_campaign",
          "Pause every running or waiting chunk of a campaign",
          (id: string) => cc.pause(id),
        ],
        [
          "resume_campaign",
          "Resume every stopped chunk of a campaign",
          (id: string) => cc.resume(id),
        ],
        [
          "cancel_campaign",
          "Stop every unfinished chunk of a campaign for good (leads found so far are kept)",
          (id: string) => cc.cancel(id),
        ],
      ] as const) {
        server.registerTool(
          name,
          {
            title,
            description: title,
            inputSchema: { campaign_id: z.string() },
            annotations: { readOnlyHint: false, destructiveHint: name === "cancel_campaign" },
          },
          guard(({ campaign_id }) => {
            if (!b.campaigns?.get(campaign_id))
              throw new Error(`No campaign with id ${campaign_id}. Call list_campaigns.`);
            return json({ campaignId: campaign_id, chunksAffected: act(campaign_id) });
          })
        );
      }
    }
  }

  return server;
}
