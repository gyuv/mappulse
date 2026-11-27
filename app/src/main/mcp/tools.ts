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
  /** Present only when the app is running and control is allowed. */
  control?: {
    start(request: Record<string, unknown>): JobRecord;
    pause(id: string): void;
    resume(id: string): boolean;
    cancel(id: string): void;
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
        "take minutes — poll get_job for progress instead of waiting.",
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
  }

  return server;
}
