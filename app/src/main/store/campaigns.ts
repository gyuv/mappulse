/**
 * Campaign records: the one thing a campaign needs that a job cannot hold, the
 * outline of its area. Stored once here instead of once per chunk job.
 *
 * Lives in jobs.db next to the jobs table. A second connection to the same
 * file is fine (the database is in WAL mode).
 */
import type Database from "better-sqlite3";
import { openDatabase } from "./db";

export interface CampaignMeta {
  /** The area's outline as a GeoJSON MultiPolygon (simplified), if the campaign was made from one. */
  area_geojson?: unknown;
  keywords: string[];
  strategy: string;
  /** Radius of every chunk, in metres. */
  radius_m?: number;
  chunk_count: number;
  target_tiles?: number;
}

export interface CampaignRecord {
  id: string;
  name: string;
  date: string;
  data: CampaignMeta;
}

interface Row {
  id: string;
  name: string;
  date: string;
  data: string;
}

export class CampaignStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    this.db = openDatabase(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        date TEXT NOT NULL,
        data TEXT NOT NULL DEFAULT '{}'
      )
    `);
  }

  put(rec: CampaignRecord): void {
    this.db
      .prepare("INSERT OR REPLACE INTO campaigns (id, name, date, data) VALUES (?, ?, ?, ?)")
      .run(rec.id, rec.name, rec.date, JSON.stringify(rec.data));
  }

  get(id: string): CampaignRecord | undefined {
    const r = this.db.prepare("SELECT * FROM campaigns WHERE id = ?").get(id) as Row | undefined;
    return r ? this.toRecord(r) : undefined;
  }

  all(): CampaignRecord[] {
    const rows = this.db.prepare("SELECT * FROM campaigns ORDER BY date DESC").all() as Row[];
    return rows.map((r) => this.toRecord(r));
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM campaigns WHERE id = ?").run(id);
  }

  close(): void {
    this.db.close();
  }

  private toRecord(r: Row): CampaignRecord {
    return { id: r.id, name: r.name, date: r.date, data: JSON.parse(r.data) as CampaignMeta };
  }
}
