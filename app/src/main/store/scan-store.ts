/**
 * ScanStore — the job checkpoint. Every tile outcome and every discovered
 * place is a row, so a pause, crash, block or app restart never loses work:
 * resuming simply continues from what the database says is unfinished.
 *
 * It is also the dedupe source of truth (UNIQUE job_id + place_key) and the
 * source for the results table and CSV export (which previously re-parsed the
 * CSV file and broke on multi-line fields).
 *
 * Lives in `scan.db` next to jobs.db. better-sqlite3 is synchronous; each
 * call is a single indexed statement, which takes microseconds.
 */
import type Database from "better-sqlite3";
import { openDatabase } from "./db";
import type { Entry } from "../scraper/entry";

export type PlaceStage = "found" | "done";

export interface TileRow {
  keyword: string;
  tile: number;
  parent: number | null;
  phase: string;
  depth: number;
  lat: number;
  lon: number;
  zoom: number;
  sizeKm: number;
  status: string;
  results: number;
  newResults: number;
  /** Results whose coordinates fall inside this tile's own footprint. */
  inTile: number;
  attempts: number;
  httpStatus: number;
  detail: string | null;
}

export interface KeywordPlanRow {
  keyword: string;
  gridZoom: number;
  cellSizeKm: number;
  zoomBump: number;
  state: "base" | "refine" | "done";
}

export interface PlaceQuery {
  jobId?: string;
  hasEmail?: boolean;
  hasPhone?: boolean;
  hasWebsite?: boolean;
  onlyEnriched?: boolean;
  keyword?: string;
  minRating?: number;
  minReviews?: number;
  maxReviews?: number;
  /** Substring of the primary category or any category. */
  category?: string;
  /** Substring of name, address or website. */
  text?: string;
  sort?: "found" | "rating" | "reviews";
  limit?: number;
  offset?: number;
}

/** How completely a job covered its area. */
export interface Coverage {
  /** Every tile ever planned, base and refinement. */
  tilesPlanned: number;
  /** Tiles that were searched to the end (found something or nothing). */
  tilesFinished: number;
  /** Tiles that never finished: still waiting, or failed (blocked, timed out…). */
  tilesUnfinished: number;
  /**
   * Finished tiles that came back full (about 100 results) and were not split
   * any finer: businesses may be hiding behind the result cap there.
   */
  tilesAtCap: number;
}

export interface JobSummary {
  tilesTotal: number;
  tilesDone: number;
  tilesFailed: number;
  places: number;
  placesDone: number;
  withEmail: number;
  withPhone: number;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS keyword_plans (
    job_id TEXT NOT NULL,
    keyword TEXT NOT NULL,
    grid_zoom INTEGER NOT NULL,
    cell_size_km REAL NOT NULL,
    zoom_bump INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'base',
    PRIMARY KEY (job_id, keyword)
  );
  CREATE TABLE IF NOT EXISTS tiles (
    job_id TEXT NOT NULL,
    keyword TEXT NOT NULL,
    tile INTEGER NOT NULL,
    parent INTEGER,
    phase TEXT NOT NULL,
    depth INTEGER NOT NULL DEFAULT 0,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    zoom INTEGER NOT NULL,
    size_km REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    results INTEGER NOT NULL DEFAULT 0,
    new_results INTEGER NOT NULL DEFAULT 0,
    in_tile INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    http_status INTEGER NOT NULL DEFAULT 0,
    detail TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (job_id, keyword, tile)
  );
  CREATE TABLE IF NOT EXISTS places (
    job_id TEXT NOT NULL,
    place_key TEXT NOT NULL,
    keyword TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    lat REAL NOT NULL DEFAULT 0,
    lon REAL NOT NULL DEFAULT 0,
    stage TEXT NOT NULL DEFAULT 'found',
    has_email INTEGER NOT NULL DEFAULT 0,
    has_phone INTEGER NOT NULL DEFAULT 0,
    entry_json TEXT NOT NULL,
    seq INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (job_id, place_key)
  );
  CREATE INDEX IF NOT EXISTS places_job_stage ON places (job_id, stage);
  CREATE INDEX IF NOT EXISTS tiles_job_status ON tiles (job_id, status);
`;

/** Stable dedupe key: Google's feature id, then link, then title+coords. */
export function placeKey(
  e: Pick<Entry, "dataId" | "link" | "title" | "latitude" | "longitude">
): string {
  return e.dataId || e.link || `${e.title}|${e.latitude.toFixed(5)}|${e.longitude.toFixed(5)}`;
}

/** Tile statuses that count as finished (not to be scanned again on resume). */
export const FINISHED_TILE_STATUSES = new Set(["ok", "empty"]);

export class ScanStore {
  private readonly db: Database.Database;
  private seq = 0;

  constructor(dbPath: string) {
    this.db = openDatabase(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");
    this.db.exec(SCHEMA);
    this.migrate();
  }

  /** Add columns introduced after the first release of this schema. */
  private migrate(): void {
    const cols = new Set(
      (this.db.prepare("PRAGMA table_info(tiles)").all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    if (!cols.has("in_tile"))
      this.db.exec("ALTER TABLE tiles ADD COLUMN in_tile INTEGER NOT NULL DEFAULT 0");
  }

  // ─── Plans ──────────────────────────────────────────────────────────────

  getPlan(jobId: string, keyword: string): KeywordPlanRow | undefined {
    const r = this.db
      .prepare(
        "SELECT keyword, grid_zoom, cell_size_km, zoom_bump, state FROM keyword_plans WHERE job_id = ? AND keyword = ?"
      )
      .get(jobId, keyword) as
      | {
          keyword: string;
          grid_zoom: number;
          cell_size_km: number;
          zoom_bump: number;
          state: KeywordPlanRow["state"];
        }
      | undefined;
    return (
      r && {
        keyword: r.keyword,
        gridZoom: r.grid_zoom,
        cellSizeKm: r.cell_size_km,
        zoomBump: r.zoom_bump,
        state: r.state,
      }
    );
  }

  /** Save a (re)plan for a keyword, replacing its previous base tiles. */
  savePlan(jobId: string, plan: KeywordPlanRow, cells: Array<{ lat: number; lon: number }>): void {
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM tiles WHERE job_id = ? AND keyword = ?")
        .run(jobId, plan.keyword);
      this.db
        .prepare(
          `INSERT INTO keyword_plans (job_id, keyword, grid_zoom, cell_size_km, zoom_bump, state)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (job_id, keyword) DO UPDATE SET grid_zoom = excluded.grid_zoom,
             cell_size_km = excluded.cell_size_km, zoom_bump = excluded.zoom_bump, state = excluded.state`
        )
        .run(jobId, plan.keyword, plan.gridZoom, plan.cellSizeKm, plan.zoomBump, plan.state);
      const ins = this.db.prepare(
        `INSERT INTO tiles (job_id, keyword, tile, parent, phase, depth, lat, lon, zoom, size_km, status, updated_at)
         VALUES (?, ?, ?, NULL, 'base', 0, ?, ?, ?, ?, 'queued', ?)`
      );
      cells.forEach((c, i) =>
        ins.run(jobId, plan.keyword, i + 1, c.lat, c.lon, plan.gridZoom, plan.cellSizeKm, now)
      );
    })();
  }

  setPlanState(jobId: string, keyword: string, state: KeywordPlanRow["state"]): void {
    this.db
      .prepare("UPDATE keyword_plans SET state = ? WHERE job_id = ? AND keyword = ?")
      .run(state, jobId, keyword);
  }

  // ─── Tiles ──────────────────────────────────────────────────────────────

  tiles(jobId: string, keyword?: string): TileRow[] {
    const rows = (
      keyword
        ? this.db
            .prepare("SELECT * FROM tiles WHERE job_id = ? AND keyword = ? ORDER BY tile")
            .all(jobId, keyword)
        : this.db.prepare("SELECT * FROM tiles WHERE job_id = ? ORDER BY keyword, tile").all(jobId)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      keyword: r.keyword as string,
      tile: r.tile as number,
      parent: (r.parent as number | null) ?? null,
      phase: r.phase as string,
      depth: r.depth as number,
      lat: r.lat as number,
      lon: r.lon as number,
      zoom: r.zoom as number,
      sizeKm: r.size_km as number,
      status: r.status as string,
      results: r.results as number,
      newResults: r.new_results as number,
      inTile: (r.in_tile as number | null) ?? 0,
      attempts: r.attempts as number,
      httpStatus: r.http_status as number,
      detail: (r.detail as string | null) ?? null,
    }));
  }

  /** Insert or update one tile (refine/retry tiles are inserted on the fly). */
  upsertTile(jobId: string, t: TileRow): void {
    this.db
      .prepare(
        `INSERT INTO tiles (job_id, keyword, tile, parent, phase, depth, lat, lon, zoom, size_km, status,
           results, new_results, in_tile, attempts, http_status, detail, updated_at)
         VALUES (@jobId, @keyword, @tile, @parent, @phase, @depth, @lat, @lon, @zoom, @sizeKm, @status,
           @results, @newResults, @inTile, @attempts, @httpStatus, @detail, @now)
         ON CONFLICT (job_id, keyword, tile) DO UPDATE SET status = excluded.status, results = excluded.results,
           new_results = excluded.new_results, in_tile = excluded.in_tile, attempts = tiles.attempts + excluded.attempts,
           http_status = excluded.http_status, detail = excluded.detail, updated_at = excluded.updated_at`
      )
      .run({ jobId, ...t, now: new Date().toISOString() });
  }

  /** On resume, tiles left "scanning" by a crash go back to the queue. */
  requeueInterruptedTiles(jobId: string): void {
    this.db
      .prepare("UPDATE tiles SET status = 'queued' WHERE job_id = ? AND status = 'scanning'")
      .run(jobId);
  }

  // ─── Places ─────────────────────────────────────────────────────────────

  /** Insert a newly discovered place. Returns false if it was already known. */
  addPlace(jobId: string, keyword: string, entry: Entry): boolean {
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO places (job_id, place_key, keyword, title, lat, lon, stage, has_email, has_phone, entry_json, seq, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'found', 0, ?, ?, ?, ?)`
      )
      .run(
        jobId,
        placeKey(entry),
        keyword,
        entry.title,
        entry.latitude,
        entry.longitude,
        entry.phone ? 1 : 0,
        JSON.stringify(entry),
        ++this.seq + Date.now() * 1000,
        new Date().toISOString()
      );
    return res.changes > 0;
  }

  completePlace(jobId: string, entry: Entry): void {
    this.db
      .prepare(
        `UPDATE places SET stage = 'done', title = ?, has_email = ?, has_phone = ?, entry_json = ?, updated_at = ?
         WHERE job_id = ? AND place_key = ?`
      )
      .run(
        entry.title,
        entry.emails.length > 0 ? 1 : 0,
        entry.phone || entry.websitePhones.length > 0 ? 1 : 0,
        JSON.stringify(entry),
        new Date().toISOString(),
        jobId,
        placeKey(entry)
      );
  }

  /** Places discovered but not yet enriched (resume feeds these back in). */
  pendingPlaces(jobId: string): Array<{ keyword: string; entry: Entry }> {
    const rows = this.db
      .prepare(
        "SELECT keyword, entry_json FROM places WHERE job_id = ? AND stage = 'found' ORDER BY seq"
      )
      .all(jobId) as Array<{ keyword: string; entry_json: string }>;
    return rows.map((r) => ({ keyword: r.keyword, entry: JSON.parse(r.entry_json) as Entry }));
  }

  /**
   * A place that another job (for example another chunk of the same campaign)
   * already looked up. Lets a chunk reuse the emails and phones that were found
   * instead of visiting the same website again.
   */
  enrichedElsewhere(key: string, otherJobIds: string[]): Entry | null {
    if (otherJobIds.length === 0) return null;
    const marks = otherJobIds.map(() => "?").join(",");
    const row = this.db
      .prepare(
        `SELECT entry_json FROM places
         WHERE place_key = ? AND stage = 'done' AND job_id IN (${marks}) LIMIT 1`
      )
      .get(key, ...otherJobIds) as { entry_json: string } | undefined;
    return row ? (JSON.parse(row.entry_json) as Entry) : null;
  }

  /**
   * Coverage of one job: how many tiles finished, how many did not, and how
   * many are still full after refinement. `cap` and `minInTile` are the
   * engine's own saturation rule, passed in so the store stays free of it.
   */
  coverage(jobId: string, cap: number, minInTile: number): Coverage {
    const t = this.db
      .prepare(
        `SELECT COUNT(*) AS planned,
           SUM(CASE WHEN status IN ('ok','empty') THEN 1 ELSE 0 END) AS finished
         FROM tiles WHERE job_id = ?`
      )
      .get(jobId) as { planned: number; finished: number | null };
    const c = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM tiles t
         WHERE t.job_id = ? AND t.status = 'ok' AND t.results >= ? AND t.in_tile >= ?
           AND NOT EXISTS (
             SELECT 1 FROM tiles k
             WHERE k.job_id = t.job_id AND k.keyword = t.keyword AND k.parent = t.tile
           )`
      )
      .get(jobId, cap, minInTile) as { n: number };
    const finished = t.finished ?? 0;
    return {
      tilesPlanned: t.planned,
      tilesFinished: finished,
      tilesUnfinished: t.planned - finished,
      tilesAtCap: c.n,
    };
  }

  /** All places in discovery order (results view / export). */
  places(jobId: string, opts: { limit?: number; offset?: number } = {}): Entry[] {
    const rows = this.db
      .prepare("SELECT entry_json FROM places WHERE job_id = ? ORDER BY seq LIMIT ? OFFSET ?")
      .all(jobId, opts.limit ?? -1, opts.offset ?? 0) as Array<{ entry_json: string }>;
    return rows.map((r) => JSON.parse(r.entry_json) as Entry);
  }

  /**
   * Filtered leads for agents (MCP) and integrations. Filters run in SQLite
   * (JSON1 over entry_json) so a 100k-lead job never loads into memory.
   */
  queryPlaces(q: PlaceQuery): { total: number; entries: Entry[] } {
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.jobId) {
      where.push("job_id = ?");
      args.push(q.jobId);
    }
    if (q.hasEmail) where.push("has_email = 1");
    if (q.hasPhone) where.push("has_phone = 1");
    if (q.hasWebsite) where.push("COALESCE(json_extract(entry_json, '$.webSite'), '') <> ''");
    if (q.onlyEnriched) where.push("stage = 'done'");
    if (q.keyword) {
      where.push("keyword = ?");
      args.push(q.keyword);
    }
    if (q.minRating != null) {
      where.push("COALESCE(json_extract(entry_json, '$.reviewRating'), 0) >= ?");
      args.push(q.minRating);
    }
    if (q.minReviews != null) {
      where.push("COALESCE(json_extract(entry_json, '$.reviewCount'), 0) >= ?");
      args.push(q.minReviews);
    }
    if (q.maxReviews != null) {
      where.push("COALESCE(json_extract(entry_json, '$.reviewCount'), 0) <= ?");
      args.push(q.maxReviews);
    }
    if (q.category) {
      where.push(
        "(json_extract(entry_json, '$.category') LIKE ? OR json_extract(entry_json, '$.categories') LIKE ?)"
      );
      args.push(`%${q.category}%`, `%${q.category}%`);
    }
    if (q.text) {
      where.push(
        "(title LIKE ? OR json_extract(entry_json, '$.address') LIKE ? OR json_extract(entry_json, '$.webSite') LIKE ?)"
      );
      args.push(`%${q.text}%`, `%${q.text}%`, `%${q.text}%`);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM places ${clause}`).get(...args) as { n: number }
    ).n;
    const order =
      q.sort === "rating"
        ? "json_extract(entry_json, '$.reviewRating') DESC, seq"
        : q.sort === "reviews"
          ? "json_extract(entry_json, '$.reviewCount') DESC, seq"
          : "seq";
    const rows = this.db
      .prepare(`SELECT entry_json FROM places ${clause} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...args, q.limit ?? 50, q.offset ?? 0) as Array<{ entry_json: string }>;
    return { total, entries: rows.map((r) => JSON.parse(r.entry_json) as Entry) };
  }

  /** Top categories of a job's leads (for agent summaries). */
  categoryCounts(jobId: string, limit = 20): Array<{ category: string; count: number }> {
    return this.db
      .prepare(
        `SELECT COALESCE(NULLIF(json_extract(entry_json, '$.category'), ''), '(none)') AS category, COUNT(*) AS count
         FROM places WHERE job_id = ? GROUP BY 1 ORDER BY count DESC, category LIMIT ?`
      )
      .all(jobId, limit) as Array<{ category: string; count: number }>;
  }

  placeKeys(jobId: string): Set<string> {
    const rows = this.db
      .prepare("SELECT place_key FROM places WHERE job_id = ?")
      .all(jobId) as Array<{ place_key: string }>;
    return new Set(rows.map((r) => r.place_key));
  }

  summary(jobId: string): JobSummary {
    const t = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
           SUM(CASE WHEN status IN ('ok','empty') THEN 1 ELSE 0 END) AS done,
           SUM(CASE WHEN status NOT IN ('ok','empty','queued','scanning') THEN 1 ELSE 0 END) AS failed
         FROM tiles WHERE job_id = ? AND phase = 'base'`
      )
      .get(jobId) as { total: number; done: number | null; failed: number | null };
    const p = this.db
      .prepare(
        `SELECT COUNT(*) AS places, SUM(stage = 'done') AS done, SUM(has_email) AS email, SUM(has_phone) AS phone
         FROM places WHERE job_id = ?`
      )
      .get(jobId) as {
      places: number;
      done: number | null;
      email: number | null;
      phone: number | null;
    };
    return {
      tilesTotal: t.total,
      tilesDone: t.done ?? 0,
      tilesFailed: t.failed ?? 0,
      places: p.places,
      placesDone: p.done ?? 0,
      withEmail: p.email ?? 0,
      withPhone: p.phone ?? 0,
    };
  }

  deleteJob(jobId: string): void {
    this.db.transaction(() => {
      for (const t of ["keyword_plans", "tiles", "places"])
        this.db.prepare(`DELETE FROM ${t} WHERE job_id = ?`).run(jobId);
    })();
  }

  close(): void {
    this.db.close();
  }
}
