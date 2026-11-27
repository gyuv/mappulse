/**
 * GridScanner — scans one keyword over the search circle, tile by tile, with
 * every tile checkpointed in ScanStore so a pause/crash/block resumes exactly
 * where it stopped.
 *
 * Phases (each resumable):
 *   1. Breadth — base tiles centre-outwards (circle-clipped). If the first
 *      tiles all hit the result cap, re-plan one zoom finer (dense area).
 *   2. Retry   — base tiles that failed (block / network / consent) get one
 *      more attempt at the end instead of becoming silent holes.
 *   3. Refine  — saturated tiles are split into 4 higher-zoom children,
 *      recursively, bounded by depth / budget / deadline.
 *
 * New, in-circle, never-seen places are handed to `onNewPlaces` immediately,
 * so enrichment runs while scanning continues (streaming, not phased).
 */
import { filterAndSortWithinRadius, type Entry } from "./entry";
import {
  BLOCK_OUTCOMES,
  searchCell,
  sleep,
  type CellOutcome,
  type SearchTransport,
} from "./cell-search";
import {
  DENSITY_PROBE_TILES,
  densityReplan,
  planBaseTiles,
  subdivideCell,
  type TilePlan,
} from "./grid";
import { randomDelay } from "./proxy";
import { MAX_RESULTS_PER_SEARCH } from "./search-job";
import type { TileLog } from "./tile-log";
import { FINISHED_TILE_STATUSES, type ScanStore, type TileRow } from "../store/scan-store";

type EmitFn = (channel: string, data?: unknown) => void;

export const MAX_SEARCHES_PER_KEYWORD = 3000;
export const MAX_REFINE_DEPTH = 3;
/**
 * Smallest child tile. Was 0.2 km, which silently disabled refinement for any
 * tile at z17+ (a z17 tile is ~0.39 km, children ~0.19 km) — exactly the dense
 * areas that get re-planned to z17/z18. Maps searches still work at z19–21.
 */
const MIN_CELL_KM = 0.05;
const MAX_TILE_ZOOM = 21;
/**
 * In-tile results needed to call a capped tile "dense". A tile is ~27% of
 * the search viewport's area, so a viewport genuinely full of businesses puts
 * roughly 25+ of its 100 results inside the tile.
 */
export const SATURATION_MIN_IN_TILE = 20;

/** Results whose coordinates fall inside the tile's square footprint. */
export function countInTile(
  entries: Entry[],
  t: { lat: number; lon: number; sizeKm: number }
): number {
  const halfLat = t.sizeKm / 111.32 / 2;
  const halfLon = t.sizeKm / (111.32 * Math.cos((t.lat * Math.PI) / 180)) / 2;
  return entries.filter(
    (e) => Math.abs(e.latitude - t.lat) <= halfLat && Math.abs(e.longitude - t.lon) <= halfLon
  ).length;
}
const EARLY_BLOCK_WINDOW = 5;
const MAX_CONSECUTIVE_BLOCKS = 8;

/**
 * Google is refusing this connection (every recent tile was a 429 / captcha /
 * block page). Propagates out of the job so it can pause with a reason
 * instead of finishing as "completed, 0 results".
 */
export class BlockedError extends Error {
  constructor(
    public readonly reason: CellOutcome,
    message: string
  ) {
    super(message);
    this.name = "BlockedError";
  }
}

export interface GridScanOptions {
  jobId: string;
  keyword: string;
  lat: number;
  lon: number;
  radiusM: number;
  userZoom: number;
  hl: string;
  transport: SearchTransport;
  store: ScanStore;
  tileLog: TileLog;
  signal: AbortSignal;
  deadline: number;
  emit: EmitFn;
  blockCooldownMs: number;
  /** Insert into the store; returns true when the place is new to this job. */
  addPlace: (entry: Entry) => boolean;
  /** Called with places that are new to the job (in circle, deduped). */
  onNewPlaces: (entries: Entry[]) => void;
  /** Override the polite delay between searches (tests). */
  pace?: () => Promise<void>;
}

export interface GridScanResult {
  searches: number;
  newPlaces: number;
  /** True when every phase ran to completion (nothing left to resume). */
  finished: boolean;
  /** Tiles that are not ok/empty (failed, or never reached because we stopped). */
  failedTiles: number;
}

export class GridScanner {
  private searches = 0;
  private newPlaces = 0;
  private consecutiveBlocks = 0;
  private slowdown = 0;
  private plan!: TilePlan;
  private zoomBump = 0;
  private tiles: TileRow[] = [];

  constructor(private readonly o: GridScanOptions) {}

  private stopped(): boolean {
    return (
      this.o.signal.aborted ||
      Date.now() > this.o.deadline ||
      this.searches >= MAX_SEARCHES_PER_KEYWORD
    );
  }

  private pace(): Promise<void> {
    if (this.o.pace) return this.o.pace();
    return sleep(randomDelay(300 + this.slowdown * 300, 800 + this.slowdown * 600), this.o.signal);
  }

  private emitPlan(replan: boolean): void {
    this.o.emit("scrape:grid", {
      jobId: this.o.jobId,
      keyword: this.o.keyword,
      replan,
      gridZoom: this.plan.gridZoom,
      totalCells: this.tiles.filter((t) => t.phase === "base").length,
      cellSizeKm: this.plan.cellSizeKm,
      transport: this.o.transport.kind,
      // Include every known tile with its status, so a resumed job's map
      // shows what is already done.
      cells: this.tiles.map((t) => ({
        tile: t.tile,
        lat: t.lat,
        lon: t.lon,
        zoom: t.zoom,
        sizeKm: t.sizeKm,
        phase: t.phase,
        depth: t.depth,
        status: t.status,
        results: t.results,
        newResults: t.newResults,
      })),
    });
  }

  /** Load the plan from the checkpoint, or create (and persist) a new one. */
  private loadOrCreatePlan(): void {
    const { store, jobId, keyword } = this.o;
    const saved = store.getPlan(jobId, keyword);
    if (saved) {
      this.zoomBump = saved.zoomBump;
      this.tiles = store.tiles(jobId, keyword);
      this.plan = {
        gridZoom: saved.gridZoom,
        cellSizeKm: saved.cellSizeKm,
        cells: this.tiles
          .filter((t) => t.phase === "base")
          .map((t) => ({ lat: t.lat, lon: t.lon })),
      };
      return;
    }
    this.plan = planBaseTiles(this.o.lat, this.o.lon, this.o.radiusM, this.o.userZoom);
    this.persistPlan("base");
  }

  private persistPlan(state: "base"): void {
    this.o.store.savePlan(
      this.o.jobId,
      {
        keyword: this.o.keyword,
        gridZoom: this.plan.gridZoom,
        cellSizeKm: this.plan.cellSizeKm,
        zoomBump: this.zoomBump,
        state,
      },
      this.plan.cells
    );
    this.tiles = this.o.store.tiles(this.o.jobId, this.o.keyword);
  }

  private nextTileNumber(): number {
    return this.tiles.reduce((m, t) => Math.max(m, t.tile), 0) + 1;
  }

  private update(tile: TileRow): void {
    const i = this.tiles.findIndex((t) => t.tile === tile.tile);
    if (i >= 0) this.tiles[i] = tile;
    else this.tiles.push(tile);
  }

  /** Scan one tile, checkpoint it, emit it. */
  private async scan(tile: TileRow): Promise<TileRow> {
    const { o } = this;
    const scanning: TileRow = { ...tile, status: "scanning", attempts: 0 };
    o.store.upsertTile(o.jobId, scanning);
    o.emit("scrape:tile", { jobId: o.jobId, ...scanning });

    const res = await searchCell(o.transport, {
      keyword: o.keyword,
      lat: tile.lat,
      lon: tile.lon,
      zoom: tile.zoom,
      hl: o.hl,
      signal: o.signal,
      blockCooldownMs: o.blockCooldownMs,
      onWait: (ms, reason) =>
        o.emit("scrape:blocked", {
          jobId: o.jobId,
          keyword: o.keyword,
          tile: tile.tile,
          reason,
          waitMs: ms,
        }),
    });
    this.searches++;

    const fresh: Entry[] = [];
    for (const e of filterAndSortWithinRadius(res.entries, o.lat, o.lon, o.radiusM)) {
      if (o.addPlace(e)) fresh.push(e);
    }
    this.newPlaces += fresh.length;
    if (fresh.length > 0) o.onNewPlaces(fresh);

    if (BLOCK_OUTCOMES.has(res.outcome)) {
      this.consecutiveBlocks++;
      this.slowdown = Math.min(this.slowdown + 1, 10);
    } else if (res.outcome === "ok" || res.outcome === "empty") {
      this.consecutiveBlocks = 0;
      this.slowdown = Math.max(0, this.slowdown - 0.25);
    }

    const inTile = countInTile(res.entries, tile);
    const last = res.attempts[res.attempts.length - 1];
    const done: TileRow = {
      ...tile,
      // A cancelled scan stays queued so resume picks it up again.
      status: res.outcome === "cancelled" ? "queued" : res.outcome,
      results: res.entries.length,
      newResults: fresh.length,
      inTile,
      attempts: res.attempts.length,
      httpStatus: last?.status ?? 0,
      detail: last?.detail ?? null,
    };
    o.store.upsertTile(o.jobId, done);
    this.update(done);
    o.tileLog.append({
      ts: new Date().toISOString(),
      jobId: o.jobId,
      keyword: o.keyword,
      tile: tile.tile,
      phase: tile.phase as "base" | "refine" | "retry",
      depth: tile.depth,
      lat: tile.lat,
      lon: tile.lon,
      zoom: tile.zoom,
      transport: o.transport.kind,
      outcome: res.outcome,
      results: res.entries.length,
      newResults: fresh.length,
      attempts: res.attempts,
      failureSample: res.failureSample?.slice(0, 500),
    });
    o.emit("scrape:tile", {
      jobId: o.jobId,
      ...done,
      saturated: this.isSaturated(done),
    });

    if (this.consecutiveBlocks >= MAX_CONSECUTIVE_BLOCKS) {
      throw new BlockedError(
        res.outcome,
        `Google is blocking this connection: ${this.consecutiveBlocks} tiles in a row returned ${res.outcome}.`
      );
    }
    return done;
  }

  /**
   * Google hit its result cap AND a good share of those results lie inside
   * this tile. Google fills its 100 results with places *around* the
   * viewport too, so "100 results" alone is true for almost every urban tile;
   * refining those re-found the same places (measured: 24 refine searches,
   * 0 new places).
   */
  private isSaturated(t: TileRow): boolean {
    return (
      t.status === "ok" && t.results >= MAX_RESULTS_PER_SEARCH && t.inTile >= SATURATION_MIN_IN_TILE
    );
  }

  /** Can this saturated tile be split further? */
  private canSplit(t: TileRow): boolean {
    return t.depth < MAX_REFINE_DEPTH && t.zoom < MAX_TILE_ZOOM && t.sizeKm / 2 >= MIN_CELL_KM;
  }

  async run(): Promise<GridScanResult> {
    const { o } = this;
    this.loadOrCreatePlan();
    const saved = o.store.getPlan(o.jobId, o.keyword);
    this.emitPlan(false);
    if (saved?.state === "done")
      return { searches: 0, newPlaces: 0, finished: true, failedTiles: 0 };

    // ── Phase 1: breadth ────────────────────────────────────────────────
    const failedThisRun: TileRow[] = [];
    let blocksInWindow = 0;
    let scannedThisRun = 0;
    let probeSaturated = 0;
    const freshPlan = () => this.tiles.every((t) => !FINISHED_TILE_STATUSES.has(t.status));
    let canReplan = freshPlan();

    for (let i = 0; i < this.tiles.length; i++) {
      if (this.stopped()) break;
      const t = this.tiles[i]!;
      if (t.phase !== "base" || FINISHED_TILE_STATUSES.has(t.status)) continue;

      const done = await this.scan(t);
      scannedThisRun++;
      if (scannedThisRun <= EARLY_BLOCK_WINDOW && BLOCK_OUTCOMES.has(done.status as CellOutcome))
        blocksInWindow++;
      if (scannedThisRun === EARLY_BLOCK_WINDOW && blocksInWindow === EARLY_BLOCK_WINDOW) {
        throw new BlockedError(
          done.status as CellOutcome,
          `Google blocked the first ${EARLY_BLOCK_WINDOW} searches (${done.status}).`
        );
      }
      if (!FINISHED_TILE_STATUSES.has(done.status) && done.status !== "queued")
        failedThisRun.push(done);
      if (this.isSaturated(done) && scannedThisRun <= DENSITY_PROBE_TILES) probeSaturated++;

      if (canReplan && scannedThisRun === DENSITY_PROBE_TILES) {
        canReplan = false;
        const finer = densityReplan(
          this.plan,
          o.lat,
          o.lon,
          o.radiusM,
          o.userZoom,
          this.zoomBump,
          probeSaturated
        );
        if (finer) {
          this.zoomBump++;
          o.emit("scrape:log", {
            jobId: o.jobId,
            level: "warn",
            text: `Dense area: first ${DENSITY_PROBE_TILES} tiles hit the result cap at z${this.plan.gridZoom}; switching to z${finer.gridZoom} (${finer.cells.length} tiles)`,
          });
          this.plan = finer;
          this.persistPlan("base"); // the finer plan re-covers the probe tiles
          this.emitPlan(true);
          failedThisRun.length = 0;
          probeSaturated = 0;
          // Allow a second bump if the finer grid is still saturated.
          canReplan = true;
          scannedThisRun = 0;
          blocksInWindow = 0;
          i = -1;
        }
      }
      await this.pace();
    }

    // ── Phase 2: retry failed base tiles once ───────────────────────────
    for (const t of failedThisRun) {
      if (this.stopped()) break;
      await this.pace();
      await this.scan({ ...t, phase: "base" });
    }

    // ── Phase 3: refine saturated tiles (resumable: tiles without children) ─
    const hasChildren = (t: TileRow) => this.tiles.some((c) => c.parent === t.tile);
    const stack = this.tiles.filter(
      (t) => this.isSaturated(t) && this.canSplit(t) && !hasChildren(t)
    );
    // Children queued by an interrupted refine pass.
    const pendingChildren = this.tiles.filter(
      (t) => t.phase === "refine" && !FINISHED_TILE_STATUSES.has(t.status)
    );
    for (const c of pendingChildren) {
      if (this.stopped()) break;
      await this.pace();
      const done = await this.scan(c);
      if (this.isSaturated(done) && this.canSplit(done) && done.newResults > 0) stack.push(done);
    }
    while (stack.length > 0 && !this.stopped()) {
      const parent = stack.pop()!;
      const subs = subdivideCell({
        lat: parent.lat,
        lon: parent.lon,
        zoom: parent.zoom,
        sizeKm: parent.sizeKm,
      });
      // Register all 4 children first so an interruption can resume them.
      const children: TileRow[] = subs.map((s) => {
        const row: TileRow = {
          keyword: o.keyword,
          tile: this.nextTileNumber(),
          parent: parent.tile,
          phase: "refine",
          depth: parent.depth + 1,
          lat: s.lat,
          lon: s.lon,
          zoom: s.zoom,
          sizeKm: s.sizeKm,
          status: "queued",
          results: 0,
          newResults: 0,
          inTile: 0,
          attempts: 0,
          httpStatus: 0,
          detail: null,
        };
        o.store.upsertTile(o.jobId, row);
        this.update(row);
        return row;
      });
      for (const c of children) {
        if (this.stopped()) break;
        await this.pace();
        const done = await this.scan(c);
        if (this.isSaturated(done) && this.canSplit(done) && done.newResults > 0) stack.push(done);
      }
    }

    // Done only when every tile succeeded. Tiles that still failed after
    // their retry keep the keyword resumable ("Retry failed tiles").
    const failedTiles = this.tiles.filter((t) => !FINISHED_TILE_STATUSES.has(t.status)).length;
    const finished = !this.stopped() && failedTiles === 0;
    if (finished) o.store.setPlanState(o.jobId, o.keyword, "done");
    return { searches: this.searches, newPlaces: this.newPlaces, finished, failedTiles };
  }
}
