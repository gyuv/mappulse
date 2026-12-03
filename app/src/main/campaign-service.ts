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
import { planChunks, type ChunkPlan, type PlanOptions } from "./campaign-planner";
import type { Entry } from "./scraper/entry";
import {
  areaBounds,
  areaToGeoJson,
  parseArea,
  pointInArea,
  simplifyArea,
  type Area,
} from "./scraper/geometry";
import { STRATEGIES, isStrategy, type Strategy } from "./scraper/strategy";
import type { CampaignRecord } from "./store/campaigns";
import type { JobData, JobRecord } from "./store/jobs";
import { placeKey, type Coverage, type JobSummary } from "./store/scan-store";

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
  jobs: {
    all(): JobRecord[];
    /** One job, if it exists. Needed to group existing jobs. */
    get?(id: string): JobRecord | undefined;
    /** Merge fields into a job's data; a field set to undefined is removed. */
    patch?(id: string, data: Partial<JobData>): void;
  };
  summary(jobId: string): JobSummary | null;
  /** Validate, save and start one job (the same path as a scan started by hand). */
  start(request: Record<string, unknown>, extra: Partial<JobData>): JobRecord;
  pause(jobId: string): void;
  resume(jobId: string): boolean;
  cancel(jobId: string): void;
  /** Where a campaign's area outline is kept. */
  store?: {
    put(rec: CampaignRecord): void;
    get(id: string): CampaignRecord | undefined;
    delete?(id: string): void;
  };
  /** Every lead of one job. */
  entries?(jobId: string): Entry[];
  /** Tile coverage of one job. */
  coverage?(jobId: string): Coverage;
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

/** Create a campaign from an outline instead of a list of circles. */
export interface AreaCampaignRequest {
  name: string;
  keywords: string[];
  /** GeoJSON Polygon, MultiPolygon, Feature or FeatureCollection (or its JSON text). */
  area: unknown;
  strategy?: string;
  /** Aim for about this many tile searches per chunk. */
  targetTiles?: number;
  lang?: string;
  email?: boolean;
  max_minutes?: number;
}

export interface AreaPlan extends ChunkPlan {
  /** The (simplified) outline, as GeoJSON, for drawing. */
  areaGeoJson: ReturnType<typeof areaToGeoJson>;
  bounds: { minLat: number; minLon: number; maxLat: number; maxLon: number };
}

export interface MergedLeads {
  leads: Array<{ entry: Entry; chunk: string }>;
  /** Leads found by more than one chunk, counted once. */
  duplicatesRemoved: number;
  /** Leads that lie outside the area outline (found in a circle's overhang), left out. */
  outsideArea: number;
  /** True when an outline was available to check against. */
  areaChecked: boolean;
}

export interface CampaignDetails {
  summary: CampaignSummary;
  areaGeoJson: ReturnType<typeof areaToGeoJson> | null;
  chunks: Array<{
    jobId: string;
    label: string;
    lat: number;
    lon: number;
    radius_m: number;
    status: string;
  }>;
  coverage: CampaignCoverage | null;
}

export interface CampaignCoverage {
  tilesPlanned: number;
  tilesFinished: number;
  tilesUnfinished: number;
  /** Full tiles that were not split any finer: businesses may be hiding there. */
  tilesAtCap: number;
  /** Share of planned tiles that finished, 0 to 100. */
  percentFinished: number;
  /** Every chunk finished, with no unfinished tile left. Says nothing about tiles at the cap. */
  complete: boolean;
  chunks: Array<{ jobId: string; chunk: string; status: string } & Coverage>;
}

/** Outline simplification for planning and storage (km). Borders stay within about 100 m. */
const OUTLINE_TOLERANCE_KM = 0.1;

export const MAX_CHUNKS = 2000;
/** Most jobs one campaign may group by hand. */
export const MAX_GROUPED_JOBS = 500;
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
  create(
    req: CampaignRequest,
    opts: { area?: Area; targetTiles?: number } = {}
  ): { campaignId: string; jobs: JobRecord[] } {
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
    this.ports.store?.put({
      id: campaignId,
      name,
      date: new Date().toISOString(),
      data: {
        keywords: req.keywords.map((k) => String(k).trim()).filter(Boolean),
        strategy,
        chunk_count: req.chunks.length,
        radius_m: req.chunks[0]?.radius_m,
        target_tiles: opts.targetTiles,
        ...(opts.area ? { area_geojson: areaToGeoJson(opts.area) } : {}),
      },
    });
    return { campaignId, jobs };
  }

  /** Parse and simplify an outline, then cover it with chunks. */
  private planFor(areaInput: unknown, opts: PlanOptions): { area: Area; plan: ChunkPlan } {
    const area = simplifyArea(parseArea(areaInput), OUTLINE_TOLERANCE_KM);
    const plan = planChunks(area, { ...opts, maxChunks: opts.maxChunks ?? MAX_CHUNKS });
    return { area, plan };
  }

  /** Plan the chunks for an outline without starting anything (the preview). */
  planArea(areaInput: unknown, opts: PlanOptions = {}): AreaPlan {
    const { area, plan } = this.planFor(areaInput, opts);
    return { ...plan, areaGeoJson: areaToGeoJson(area), bounds: areaBounds(area) };
  }

  /** Cover an outline with chunks and start the campaign. */
  createFromArea(req: AreaCampaignRequest): {
    campaignId: string;
    jobs: JobRecord[];
    plan: ChunkPlan;
  } {
    const { area, plan } = this.planFor(req.area, {
      strategy: req.strategy,
      targetTiles: req.targetTiles,
    });
    if (plan.tooMany || plan.chunks.length === 0)
      throw new Error(plan.warnings[0] ?? "No chunk could be planned for this area");
    const made = this.create(
      {
        name: req.name,
        keywords: req.keywords,
        strategy: plan.strategy,
        lang: req.lang,
        email: req.email,
        max_minutes: req.max_minutes,
        chunks: plan.chunks,
      },
      { area, targetTiles: req.targetTiles }
    );
    return { ...made, plan };
  }

  /** Everything the campaign screen needs: progress, outline, chunk circles and coverage. */
  details(campaignId: string): CampaignDetails | null {
    const summary = this.get(campaignId);
    if (!summary) return null;
    const { children, ...rest } = summary;
    const area = this.areaOf(campaignId);
    return {
      summary: rest,
      areaGeoJson: area ? areaToGeoJson(area) : null,
      chunks: children.map((j) => ({
        jobId: j.id,
        label: j.data.campaign_chunk ?? j.name,
        lat: Number(j.data.lat),
        lon: Number(j.data.lon),
        radius_m: j.data.radius ?? 0,
        status: j.status,
      })),
      coverage: this.coverage(campaignId),
    };
  }

  /** The area outline a campaign was made from, if it has one. */
  areaOf(campaignId: string): Area | null {
    const g = this.ports.store?.get(campaignId)?.data.area_geojson;
    if (!g) return null;
    try {
      return parseArea(g);
    } catch {
      return null;
    }
  }

  /** Every lead of the campaign, each business once, and only those inside the area. */
  mergedLeads(campaignId: string, opts: { insideOnly?: boolean } = {}): MergedLeads {
    const area = opts.insideOnly === false ? null : this.areaOf(campaignId);
    const byKey = new Map<string, { entry: Entry; chunk: string }>();
    let duplicates = 0;
    let outside = 0;
    for (const job of this.children(campaignId)) {
      const chunk = job.data.campaign_chunk ?? job.name;
      for (const entry of this.ports.entries?.(job.id) ?? []) {
        if (area && !pointInArea(area, entry.latitude, entry.longitude)) {
          outside++;
          continue;
        }
        const key = placeKey(entry);
        const seen = byKey.get(key);
        if (!seen) {
          byKey.set(key, { entry, chunk });
          continue;
        }
        duplicates++;
        // Keep the copy that has contact details, if only one does.
        if (seen.entry.emails.length === 0 && entry.emails.length > 0)
          byKey.set(key, { entry, chunk: seen.chunk });
      }
    }
    return {
      leads: [...byKey.values()],
      duplicatesRemoved: duplicates,
      outsideArea: outside,
      areaChecked: !!area,
    };
  }

  /** How completely the chunks covered the area, and where there may be gaps. */
  coverage(campaignId: string): CampaignCoverage | null {
    const children = this.children(campaignId);
    if (children.length === 0 || !this.ports.coverage) return null;
    const chunks = children.map((j) => ({
      jobId: j.id,
      chunk: j.data.campaign_chunk ?? j.name,
      status: j.status,
      ...this.ports.coverage!(j.id),
    }));
    const sum = (pick: (c: Coverage) => number) => chunks.reduce((n, c) => n + pick(c), 0);
    const planned = sum((c) => c.tilesPlanned);
    const finished = sum((c) => c.tilesFinished);
    const unfinished = sum((c) => c.tilesUnfinished);
    return {
      tilesPlanned: planned,
      tilesFinished: finished,
      tilesUnfinished: unfinished,
      tilesAtCap: sum((c) => c.tilesAtCap),
      percentFinished: planned === 0 ? 0 : Math.round((finished / planned) * 100),
      complete: children.every((j) => j.status === "completed") && unfinished === 0,
      chunks,
    };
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

  /**
   * Group jobs that already exist into a campaign, so they are viewed,
   * paused, resumed and exported together. Nothing is started or stopped:
   * the jobs only gain a shared campaign id.
   */
  group(jobIds: string[], name: string): { campaignId: string; jobs: JobRecord[] } {
    const title = name?.trim();
    if (!title) throw new Error("Give the campaign a name");
    const ids = [...new Set(jobIds)];
    if (ids.length < 2) throw new Error("Choose at least two jobs to group");
    if (ids.length > MAX_GROUPED_JOBS)
      throw new Error(`A campaign can group at most ${MAX_GROUPED_JOBS} jobs`);
    const store = this.ports.jobs;
    if (!store.get || !store.patch) throw new Error("Grouping jobs is not available here");

    const jobs = ids.map((id) => {
      const job = store.get!(id);
      if (!job) throw new Error(`Job ${id} was not found`);
      if (job.data.campaign_id)
        throw new Error(`"${job.name}" already belongs to a campaign. Ungroup it first.`);
      return job;
    });

    const campaignId = crypto.randomUUID();
    jobs.forEach((job, index) =>
      store.patch!(job.id, {
        campaign_id: campaignId,
        campaign_name: title,
        campaign_chunk: job.name || `Job ${index + 1}`,
        campaign_index: index,
      })
    );

    const keywords = [...new Set(jobs.flatMap((j) => j.data.keywords ?? []))];
    this.ports.store?.put({
      id: campaignId,
      name: title,
      date: new Date().toISOString(),
      data: {
        keywords,
        strategy: jobs[0]!.data.strategy ?? "standard",
        chunk_count: jobs.length,
      },
    });
    return {
      campaignId,
      jobs: jobs.map((j) => ({ ...j, data: { ...j.data, campaign_id: campaignId } })),
    };
  }

  /** Take the jobs out of a campaign. The jobs and their leads are kept. Returns how many. */
  ungroup(campaignId: string): number {
    const store = this.ports.jobs;
    if (!store.patch) throw new Error("Ungrouping is not available here");
    const children = this.children(campaignId);
    for (const job of children)
      store.patch(job.id, {
        campaign_id: undefined,
        campaign_name: undefined,
        campaign_chunk: undefined,
        campaign_index: undefined,
      });
    this.ports.store?.delete?.(campaignId);
    return children.length;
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
