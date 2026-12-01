import type Database from "better-sqlite3";
import { openDatabase } from "./db";

/** Job parameters and run metadata (stored as JSON in jobs.data). */
export interface JobData {
  keywords?: string[];
  lang?: string;
  zoom?: number;
  lat?: string;
  lon?: string;
  depth?: number;
  email?: boolean;
  fast_mode?: boolean;
  place_pages?: boolean;
  radius?: number;
  max_time?: number;
  proxies?: string[];
  delay?: number;
  strategy?: string;
  monitor_reviews?: boolean;
  reviews_after?: string;
  reviews_before?: string;
  search_transport?: "api" | "page" | "impit";
  /** Why the job failed or paused (captcha, rate-limited, time-limit, …). */
  failure_reason?: string | null;
  /** ISO time a blocked job auto-resumes. */
  resume_at?: string | null;
  /** Last error message for failed jobs. */
  error?: string | null;
  /** Set on every job that belongs to a campaign (one big area scanned in chunks). */
  campaign_id?: string;
  campaign_name?: string;
  /** This job's chunk of the campaign area, e.g. "Al-Kharj, north". */
  campaign_chunk?: string;
  /** Position of the chunk in the campaign; sets the order they run in. */
  campaign_index?: number;
}

export interface JobRecord {
  id: string;
  name: string;
  date: string;
  status: string;
  data: JobData;
}

interface JobRow {
  id: string;
  name: string;
  date: string;
  status: string;
  data: string;
}

function toRecord(r: JobRow): JobRecord {
  return {
    id: r.id,
    name: r.name,
    date: r.date,
    status: r.status,
    data: JSON.parse(r.data) as JobData,
  };
}

/** Current jobs table schema. */
const CREATE_JOBS = `
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    data TEXT NOT NULL DEFAULT '{}'
  )
`;

export class JobStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = openDatabase(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.migrate();
  }

  /**
   * Bring the jobs table up to the current schema, preserving existing rows.
   *
   * Older builds stored jobs with integer `created_at`/`updated_at` columns
   * and statuses like "ok". The current schema uses a `date` TEXT column and
   * "completed"/"failed" statuses. Without this migration, opening a database
   * created by an older build makes every query that references `date` throw
   * ("no such column: date"), which surfaces in the UI as "0 jobs".
   */
  private migrate(): void {
    const table = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'jobs'")
      .get();

    if (!table) {
      this.db.exec(CREATE_JOBS);
      return;
    }

    const cols = this.db.prepare("PRAGMA table_info(jobs)").all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));

    // Already on the current schema.
    if (names.has("date")) return;

    if (names.has("created_at")) {
      // Legacy schema — rebuild the table, carrying existing rows over.
      this.db.transaction(() => {
        this.db.exec(`ALTER TABLE jobs RENAME TO jobs_legacy`);
        this.db.exec(CREATE_JOBS);
        this.db.exec(`
          INSERT INTO jobs (id, name, date, status, data)
          SELECT
            id,
            name,
            strftime('%Y-%m-%dT%H:%M:%SZ', created_at, 'unixepoch'),
            CASE
              WHEN status IN ('ok', 'done', 'success', 'completed') THEN 'completed'
              WHEN status IN ('fail', 'failed', 'error') THEN 'failed'
              ELSE status
            END,
            data
          FROM jobs_legacy
        `);
        this.db.exec(`DROP TABLE jobs_legacy`);
      })();
    } else {
      // Unknown legacy schema — recreate empty rather than crash on every query.
      this.db.exec(`DROP TABLE jobs`);
      this.db.exec(CREATE_JOBS);
    }
  }

  create(job: JobRecord): void {
    this.db
      .prepare("INSERT INTO jobs (id, name, date, status, data) VALUES (?, ?, ?, ?, ?)")
      .run(job.id, job.name, job.date, job.status, JSON.stringify(job.data));
  }

  all(): JobRecord[] {
    const rows = this.db.prepare("SELECT * FROM jobs ORDER BY date DESC").all() as JobRow[];
    return rows.map(toRecord);
  }

  get(id: string): JobRecord | undefined {
    const row = this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
    return row ? toRecord(row) : undefined;
  }

  updateStatus(id: string, status: string): void {
    this.db.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(status, id);
  }

  /**
   * Update the job's data field (e.g. to record failure_reason).
   */
  updateData(id: string, data: Partial<JobData>): void {
    const existing = this.get(id);
    if (!existing) return;
    const merged = { ...existing.data, ...data };
    this.db.prepare("UPDATE jobs SET data = ? WHERE id = ?").run(JSON.stringify(merged), id);
  }

  /**
   * Mark jobs left running by a previous session (crash, quit, power loss) as
   * "interrupted" so the UI offers Resume.
   */
  resetStaleJobs(): void {
    // The checkpoint (ScanStore) survives restarts, so these can be resumed.
    this.db
      .prepare(
        "UPDATE jobs SET status = 'interrupted' WHERE status IN ('pending', 'queued', 'running')"
      )
      .run();
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
  }

  close(): void {
    this.db.close();
  }
}
