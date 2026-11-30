/**
 * Campaigns: one big area scanned as several smaller jobs ("chunks"), viewed
 * and controlled as one unit.
 *
 * A campaign is not a table of its own yet. Each child job carries the
 * campaign's id, name and its own chunk label in `jobs.data`, and a campaign
 * is the group of jobs that share an id. That keeps old databases working
 * with no migration. (A table arrives with area outlines, which need
 * somewhere to be stored.)
 *
 * Jobs run through the engine's queue, so a campaign of fifty chunks still
 * runs only as many at a time as the user allowed.
 *
 * Electron-free: everything it needs is passed in, so it is easy to test.
 */
import crypto from "crypto";
import { STRATEGIES, isStrategy, type Strategy } from "./scraper/strategy";
import type { JobData, JobRecord } from "./store/jobs";
import type { JobSummary } from "./store/scan-store";

export interface CampaignChunk {
  /** Readable name, e.g. "Riyadh centre" or "Al-Kharj, north". */
  label: string;
  lat: number;
  lon: number;
  radius_m: number;
}

export interface CampaignRequest {
  name: string;
  keywords: string[];
  strategy?: string;
  lang?: string;
  email?: boolean;
  max_minutes?: number;
  chunks: CampaignChunk[];
}

/** What the service needs from the app. */
export interface CampaignPorts {
  jobs: { all(): JobRecord[] };
  summary(jobId: string): JobSummary | null;
  /** Validate, save and start one job (the same path as a scan started by hand). */
  start(request: Record<string, unknown>, extra: Partial<JobData>): JobRecord;
  pause(jobId: string): void;
  resume(jobId: string): boolean;
  cancel(jobId: string): void;
}

export type CampaignStatus = "running" | "paused" | "completed" | "failed" | "cancelled";

export interface CampaignSummary {
  id: string;
  name: string;
  created: string;
  status: CampaignStatus;
  /** Jobs by status, plus the total. */
  jobs: { total: number } & Record<string, number>;
  tilesTotal: number;
  tilesDone: number;
  leads: number;
  withEmail: number;
  withPhone: number;
}

export const MAX_CHUNKS = 200;
export const MAX_RADIUS_M = 50_000;
const MIN_RADIUS_M = 100;

const LIVE = new Set(["pending", "queued", "running"]);
const RESUMABLE = new Set(["paused", "interrupted", "failed", "cancelled"]);

function validate(req: CampaignRequest): void {
  if (!req.name?.trim()) throw new Error("Give the campaign a name");
  if (!Array.isArray(req.keywords) || req.keywords.every((k) => !String(k).trim()))
    throw new Error("At least one keyword is required");
  if (!Array.isArray(req.chunks) || req.chunks.length === 0)
    throw new Error("A campaign needs at least one chunk");
  if (req.chunks.length > MAX_CHUNKS)
    throw new Error(`A campaign can have at most ${MAX_CHUNKS} chunks`);
  req.chunks.forEach((c, i) => {
    const where = `Chunk ${i + 1}${c.label ? ` (${c.label})` : ""}`;
    if (!c.label?.trim()) throw new Error(`Chunk ${i + 1} needs a label`);
    if (!Number.isFinite(c.lat) || c.lat < -90 || c.lat > 90)
      throw new Error(`${where}: latitude must be between -90 and 90`);
    if (!Number.isFinite(c.lon) || c.lon < -180 || c.lon > 180)
      throw new Error(`${where}: longitude must be between -180 and 180`);
    if (!Number.isFinite(c.radius_m) || c.radius_m < MIN_RADIUS_M || c.radius_m > MAX_RADIUS_M)
      throw new Error(`${where}: radius must be between ${MIN_RADIUS_M} m and ${MAX_RADIUS_M} m`);
  });
}

function statusOf(counts: Record<string, number>, total: number): CampaignStatus {
  const n = (k: string) => counts[k] ?? 0;
  if (n("running") + n("queued") + n("pending") > 0) return "running";
  if (n("completed") === total) return "completed";
  if (n("paused") + n("interrupted") > 0) return "paused";
  if (n("failed") > 0) return "failed";
  if (n("cancelled") + n("completed") === total) return "cancelled";
  return "paused";
}

export class CampaignService {
  constructor(private readonly ports: CampaignPorts) {}

  /** Create the child jobs and start them; the engine's queue sets the pace. */
  create(req: CampaignRequest): { campaignId: string; jobs: JobRecord[] } {
    validate(req);
    const strategy: Strategy = isStrategy(req.strategy) ? req.strategy : "standard";
    const preset = STRATEGIES[strategy];
    const campaignId = crypto.randomUUID();
    const name = req.name.trim();
    const jobs = req.chunks.map((chunk, index) =>
      this.ports.start(
        {
          name: `${name} · ${chunk.label}`.slice(0, 200),
          keywords: req.keywords
            .map((k) => String(k).trim())
            .filter(Boolean)
            .join("\n"),
          lang: req.lang ?? "en",
          zoom: preset.zoom,
          depth: preset.depth,
          fast_mode: preset.fastMode,
          lat: chunk.lat.toFixed(6),
          lon: chunk.lon.toFixed(6),
          radius: chunk.radius_m,
          email: req.email ?? true,
          strategy,
          max_time: `${req.max_minutes ?? 120}m`,
        },
        {
          campaign_id: campaignId,
          campaign_name: name,
          campaign_chunk: chunk.label,
          campaign_index: index,
        }
      )
    );
    return { campaignId, jobs };
  }

  /** The jobs of one campaign, in the order the chunks were given. */
  children(campaignId: string): JobRecord[] {
    return this.ports.jobs
      .all()
      .filter((j) => j.data.campaign_id === campaignId)
      .sort((a, b) => (a.data.campaign_index ?? 0) - (b.data.campaign_index ?? 0));
  }

  /** Every campaign, newest first. */
  list(): CampaignSummary[] {
    const groups = new Map<string, JobRecord[]>();
    for (const j of this.ports.jobs.all()) {
      const id = j.data.campaign_id;
      if (!id) continue;
      const g = groups.get(id) ?? [];
      g.push(j);
      groups.set(id, g);
    }
    return [...groups.values()]
      .map((g) => this.summarise(g))
      .sort((a, b) => b.created.localeCompare(a.created));
  }

  get(campaignId: string): (CampaignSummary & { children: JobRecord[] }) | null {
    const children = this.children(campaignId);
    if (children.length === 0) return null;
    return { ...this.summarise(children), children };
  }

  /** Pause every chunk that is running or waiting. Returns how many were paused. */
  pause(campaignId: string): number {
    let n = 0;
    for (const j of this.children(campaignId))
      if (LIVE.has(j.status)) {
        this.ports.pause(j.id);
        n++;
      }
    return n;
  }

  /** Resume every chunk that stopped before finishing. Returns how many were queued to run. */
  resume(campaignId: string): number {
    let n = 0;
    for (const j of this.children(campaignId))
      if (RESUMABLE.has(j.status) && this.ports.resume(j.id)) n++;
    return n;
  }

  /** Stop every unfinished chunk for good (what was found is kept). */
  cancel(campaignId: string): number {
    let n = 0;
    for (const j of this.children(campaignId))
      if (LIVE.has(j.status) || j.status === "paused" || j.status === "interrupted") {
        this.ports.cancel(j.id);
        n++;
      }
    return n;
  }

  private summarise(children: JobRecord[]): CampaignSummary {
    const counts: Record<string, number> = {};
    let tilesTotal = 0;
    let tilesDone = 0;
    let leads = 0;
    let withEmail = 0;
    let withPhone = 0;
    for (const j of children) {
      counts[j.status] = (counts[j.status] ?? 0) + 1;
      const s = this.ports.summary(j.id);
      if (!s) continue;
      tilesTotal += s.tilesTotal;
      tilesDone += s.tilesDone;
      leads += s.places;
      withEmail += s.withEmail;
      withPhone += s.withPhone;
    }
    const first = children[0]!;
    return {
      id: first.data.campaign_id!,
      name: first.data.campaign_name ?? "Campaign",
      created: children.reduce((min, j) => (j.date < min ? j.date : min), first.date),
      status: statusOf(counts, children.length),
      jobs: { total: children.length, ...counts },
      tilesTotal,
      tilesDone,
      leads,
      withEmail,
      withPhone,
    };
  }
}
