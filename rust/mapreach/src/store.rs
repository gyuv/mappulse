//! SQLite checkpoint (port of `scan-store.ts`, same tables and columns):
//! every tile outcome and every place is a row, so pause / crash / block
//! never loses work and resume continues from what the DB says is unfinished.

use std::path::Path;
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::place::Place;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', data TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS keyword_plans (
  job_id TEXT NOT NULL, keyword TEXT NOT NULL, grid_zoom INTEGER NOT NULL,
  cell_size_km REAL NOT NULL, zoom_bump INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'base', PRIMARY KEY (job_id, keyword)
);
CREATE TABLE IF NOT EXISTS tiles (
  job_id TEXT NOT NULL, keyword TEXT NOT NULL, tile INTEGER NOT NULL, parent INTEGER,
  phase TEXT NOT NULL, depth INTEGER NOT NULL DEFAULT 0, lat REAL NOT NULL, lon REAL NOT NULL,
  zoom INTEGER NOT NULL, size_km REAL NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
  results INTEGER NOT NULL DEFAULT 0, new_results INTEGER NOT NULL DEFAULT 0,
  in_tile INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER NOT NULL DEFAULT 0, detail TEXT, updated_at TEXT NOT NULL,
  PRIMARY KEY (job_id, keyword, tile)
);
CREATE TABLE IF NOT EXISTS places (
  job_id TEXT NOT NULL, place_key TEXT NOT NULL, keyword TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '', lat REAL NOT NULL DEFAULT 0, lon REAL NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'found', has_email INTEGER NOT NULL DEFAULT 0,
  has_phone INTEGER NOT NULL DEFAULT 0, entry_json TEXT NOT NULL, seq INTEGER NOT NULL,
  updated_at TEXT NOT NULL, PRIMARY KEY (job_id, place_key)
);
CREATE INDEX IF NOT EXISTS places_job_stage ON places (job_id, stage);
CREATE INDEX IF NOT EXISTS tiles_job_status ON tiles (job_id, status);
"#;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TileRow {
    pub keyword: String,
    pub tile: i64,
    pub parent: Option<i64>,
    pub phase: String,
    pub depth: i64,
    pub lat: f64,
    pub lon: f64,
    pub zoom: u32,
    pub size_km: f64,
    pub status: String,
    pub results: i64,
    pub new_results: i64,
    pub in_tile: i64,
    pub attempts: i64,
    pub http_status: i64,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct KeywordPlan {
    pub grid_zoom: u32,
    pub cell_size_km: f64,
    pub zoom_bump: u32,
    pub state: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Summary {
    pub tiles_total: i64,
    pub tiles_done: i64,
    pub tiles_failed: i64,
    pub places: i64,
    pub places_done: i64,
    pub with_email: i64,
    pub with_phone: i64,
}

/// Job parameters stored with the job (so Resume needs nothing else).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JobParams {
    pub keywords: Vec<String>,
    pub lat: f64,
    pub lon: f64,
    pub radius_m: f64,
    pub zoom: u32,
    pub lang: String,
    pub enrich: bool,
    pub proxies: Vec<String>,
    pub max_minutes: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JobRow {
    pub id: String,
    pub name: String,
    pub date: String,
    pub status: String,
    pub params: JobParams,
}

pub const FINISHED: [&str; 2] = ["ok", "empty"];

fn now() -> String {
    // RFC 3339 without pulling in chrono.
    let d = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    format!("{}", d.as_millis())
}

pub struct Store {
    db: Mutex<Connection>,
}

impl Store {
    pub fn open(path: impl AsRef<Path>) -> rusqlite::Result<Self> {
        let db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.execute_batch(SCHEMA)?;
        Ok(Self { db: Mutex::new(db) })
    }

    pub fn in_memory() -> rusqlite::Result<Self> {
        let db = Connection::open_in_memory()?;
        db.execute_batch(SCHEMA)?;
        Ok(Self { db: Mutex::new(db) })
    }

    fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ── Jobs ────────────────────────────────────────────────────────────
    pub fn create_job(&self, job: &JobRow) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO jobs (id, name, date, status, data) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![job.id, job.name, job.date, job.status, serde_json::to_string(&job.params).unwrap()],
        )?;
        Ok(())
    }

    pub fn job(&self, id: &str) -> rusqlite::Result<Option<JobRow>> {
        self.conn()
            .query_row("SELECT id, name, date, status, data FROM jobs WHERE id = ?1", [id], |r| {
                let data: String = r.get(4)?;
                Ok(JobRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    date: r.get(2)?,
                    status: r.get(3)?,
                    params: serde_json::from_str(&data).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e))
                    })?,
                })
            })
            .optional()
    }

    pub fn jobs(&self) -> rusqlite::Result<Vec<JobRow>> {
        let ids: Vec<String> = {
            let c = self.conn();
            let mut st = c.prepare("SELECT id FROM jobs ORDER BY date DESC")?;
            let rows = st.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
            rows
        };
        Ok(ids.iter().filter_map(|id| self.job(id).ok().flatten()).collect())
    }

    pub fn set_job_status(&self, id: &str, status: &str) -> rusqlite::Result<()> {
        self.conn().execute("UPDATE jobs SET status = ?1 WHERE id = ?2", params![status, id])?;
        Ok(())
    }

    /// Jobs left running by a crash/quit become resumable.
    pub fn mark_interrupted(&self) -> rusqlite::Result<usize> {
        self.conn().execute("UPDATE jobs SET status = 'interrupted' WHERE status IN ('pending','running')", [])
    }

    pub fn delete_job(&self, id: &str) -> rusqlite::Result<()> {
        let c = self.conn();
        for t in ["jobs", "keyword_plans", "tiles", "places"] {
            let col = if t == "jobs" { "id" } else { "job_id" };
            c.execute(&format!("DELETE FROM {t} WHERE {col} = ?1"), [id])?;
        }
        Ok(())
    }

    // ── Plans & tiles ───────────────────────────────────────────────────
    pub fn plan(&self, job: &str, keyword: &str) -> rusqlite::Result<Option<KeywordPlan>> {
        self.conn()
            .query_row(
                "SELECT grid_zoom, cell_size_km, zoom_bump, state FROM keyword_plans WHERE job_id = ?1 AND keyword = ?2",
                [job, keyword],
                |r| Ok(KeywordPlan { grid_zoom: r.get(0)?, cell_size_km: r.get(1)?, zoom_bump: r.get(2)?, state: r.get(3)? }),
            )
            .optional()
    }

    /// Save a (re)plan, replacing the keyword's previous base tiles.
    pub fn save_plan(&self, job: &str, keyword: &str, plan: &KeywordPlan, cells: &[crate::geo::Point]) -> rusqlite::Result<()> {
        let mut c = self.conn();
        let tx = c.transaction()?;
        tx.execute("DELETE FROM tiles WHERE job_id = ?1 AND keyword = ?2", [job, keyword])?;
        tx.execute(
            "INSERT INTO keyword_plans (job_id, keyword, grid_zoom, cell_size_km, zoom_bump, state) VALUES (?1,?2,?3,?4,?5,?6)
             ON CONFLICT (job_id, keyword) DO UPDATE SET grid_zoom=excluded.grid_zoom, cell_size_km=excluded.cell_size_km,
             zoom_bump=excluded.zoom_bump, state=excluded.state",
            params![job, keyword, plan.grid_zoom, plan.cell_size_km, plan.zoom_bump, plan.state],
        )?;
        {
            let mut ins = tx.prepare(
                "INSERT INTO tiles (job_id, keyword, tile, parent, phase, depth, lat, lon, zoom, size_km, status, updated_at)
                 VALUES (?1, ?2, ?3, NULL, 'base', 0, ?4, ?5, ?6, ?7, 'queued', ?8)",
            )?;
            let ts = now();
            for (i, p) in cells.iter().enumerate() {
                ins.execute(params![job, keyword, i as i64 + 1, p.lat, p.lon, plan.grid_zoom, plan.cell_size_km, ts])?;
            }
        }
        tx.commit()
    }

    pub fn set_plan_state(&self, job: &str, keyword: &str, state: &str) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE keyword_plans SET state = ?1 WHERE job_id = ?2 AND keyword = ?3",
            params![state, job, keyword],
        )?;
        Ok(())
    }

    pub fn tiles(&self, job: &str, keyword: Option<&str>) -> rusqlite::Result<Vec<TileRow>> {
        let c = self.conn();
        let sql = "SELECT keyword, tile, parent, phase, depth, lat, lon, zoom, size_km, status, results, new_results,
                   in_tile, attempts, http_status, detail FROM tiles WHERE job_id = ?1 AND (?2 IS NULL OR keyword = ?2)
                   ORDER BY keyword, tile";
        let mut st = c.prepare(sql)?;
        let rows = st
            .query_map(params![job, keyword], |r| {
                Ok(TileRow {
                    keyword: r.get(0)?,
                    tile: r.get(1)?,
                    parent: r.get(2)?,
                    phase: r.get(3)?,
                    depth: r.get(4)?,
                    lat: r.get(5)?,
                    lon: r.get(6)?,
                    zoom: r.get(7)?,
                    size_km: r.get(8)?,
                    status: r.get(9)?,
                    results: r.get(10)?,
                    new_results: r.get(11)?,
                    in_tile: r.get(12)?,
                    attempts: r.get(13)?,
                    http_status: r.get(14)?,
                    detail: r.get(15)?,
                })
            })?
            .collect();
        rows
    }

    pub fn upsert_tile(&self, job: &str, t: &TileRow) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT INTO tiles (job_id, keyword, tile, parent, phase, depth, lat, lon, zoom, size_km, status, results,
               new_results, in_tile, attempts, http_status, detail, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)
             ON CONFLICT (job_id, keyword, tile) DO UPDATE SET status=excluded.status, results=excluded.results,
               new_results=excluded.new_results, in_tile=excluded.in_tile, attempts=tiles.attempts+excluded.attempts,
               http_status=excluded.http_status, detail=excluded.detail, updated_at=excluded.updated_at",
            params![
                job, t.keyword, t.tile, t.parent, t.phase, t.depth, t.lat, t.lon, t.zoom, t.size_km, t.status,
                t.results, t.new_results, t.in_tile, t.attempts, t.http_status, t.detail, now()
            ],
        )?;
        Ok(())
    }

    pub fn requeue_interrupted_tiles(&self, job: &str) -> rusqlite::Result<()> {
        self.conn().execute("UPDATE tiles SET status='queued' WHERE job_id=?1 AND status='scanning'", [job])?;
        Ok(())
    }

    // ── Places ──────────────────────────────────────────────────────────
    /// Insert a newly found place; false if this job already has it.
    pub fn add_place(&self, job: &str, keyword: &str, p: &Place) -> rusqlite::Result<bool> {
        let n = self.conn().execute(
            "INSERT OR IGNORE INTO places (job_id, place_key, keyword, title, lat, lon, stage, has_email, has_phone,
               entry_json, seq, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,'found',0,?7,?8,(SELECT COALESCE(MAX(seq),0)+1 FROM places WHERE job_id=?1),?9)",
            params![job, p.key(), keyword, p.title, p.latitude, p.longitude, !p.phone.is_empty(), serde_json::to_string(p).unwrap(), now()],
        )?;
        Ok(n > 0)
    }

    pub fn complete_place(&self, job: &str, p: &Place) -> rusqlite::Result<()> {
        self.conn().execute(
            "UPDATE places SET stage='done', title=?1, has_email=?2, has_phone=?3, entry_json=?4, updated_at=?5
             WHERE job_id=?6 AND place_key=?7",
            params![
                p.title,
                !p.emails.is_empty(),
                !p.phone.is_empty() || !p.website_phones.is_empty(),
                serde_json::to_string(p).unwrap(),
                now(),
                job,
                p.key()
            ],
        )?;
        Ok(())
    }

    fn places_where(&self, job: &str, cond: &str, limit: i64, offset: i64) -> rusqlite::Result<Vec<(String, Place)>> {
        let c = self.conn();
        let mut st = c.prepare(&format!(
            "SELECT keyword, entry_json FROM places WHERE job_id=?1 {cond} ORDER BY seq LIMIT ?2 OFFSET ?3"
        ))?;
        let rows = st
            .query_map(params![job, limit, offset], |r| {
                let k: String = r.get(0)?;
                let j: String = r.get(1)?;
                Ok((k, serde_json::from_str::<Place>(&j).unwrap_or_default()))
            })?
            .collect();
        rows
    }

    /// Found but not yet enriched (resume feeds these back in).
    pub fn pending_places(&self, job: &str) -> rusqlite::Result<Vec<(String, Place)>> {
        self.places_where(job, "AND stage='found'", -1, 0)
    }

    pub fn places(&self, job: &str, limit: i64, offset: i64) -> rusqlite::Result<Vec<Place>> {
        Ok(self.places_where(job, "", limit, offset)?.into_iter().map(|(_, p)| p).collect())
    }

    pub fn summary(&self, job: &str) -> rusqlite::Result<Summary> {
        let c = self.conn();
        let (tiles_total, tiles_done, tiles_failed): (i64, i64, i64) = c.query_row(
            "SELECT COUNT(*), COALESCE(SUM(status IN ('ok','empty')),0),
                    COALESCE(SUM(status NOT IN ('ok','empty','queued','scanning')),0)
             FROM tiles WHERE job_id=?1 AND phase='base'",
            [job],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let (places, places_done, with_email, with_phone): (i64, i64, i64, i64) = c.query_row(
            "SELECT COUNT(*), COALESCE(SUM(stage='done'),0), COALESCE(SUM(has_email),0), COALESCE(SUM(has_phone),0)
             FROM places WHERE job_id=?1",
            [job],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        Ok(Summary { tiles_total, tiles_done, tiles_failed, places, places_done, with_email, with_phone })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::Point;

    fn place(id: &str) -> Place {
        Place { data_id: format!("0x1:0x{id}"), title: format!("Place {id}"), ..Default::default() }
    }

    #[test]
    fn plans_tiles_and_resume_state() {
        let s = Store::in_memory().unwrap();
        let plan = KeywordPlan { grid_zoom: 16, cell_size_km: 1.0, zoom_bump: 0, state: "base".into() };
        s.save_plan("j", "k", &plan, &[Point { lat: 1.0, lon: 2.0 }, Point { lat: 3.0, lon: 4.0 }]).unwrap();
        let mut t = s.tiles("j", Some("k")).unwrap();
        assert_eq!(t.iter().map(|x| x.status.as_str()).collect::<Vec<_>>(), ["queued", "queued"]);
        t[0].status = "scanning".into();
        s.upsert_tile("j", &t[0]).unwrap();
        s.requeue_interrupted_tiles("j").unwrap();
        assert_eq!(s.tiles("j", None).unwrap()[0].status, "queued");
        t[0].status = "ok".into();
        t[0].attempts = 2;
        s.upsert_tile("j", &t[0]).unwrap();
        s.upsert_tile("j", &t[0]).unwrap();
        assert_eq!(s.tiles("j", None).unwrap()[0].attempts, 4);
        assert_eq!(s.summary("j").unwrap().tiles_done, 1);
    }

    #[test]
    fn places_dedupe_and_stages() {
        let s = Store::in_memory().unwrap();
        assert!(s.add_place("j", "k", &place("a")).unwrap());
        assert!(!s.add_place("j", "k", &place("a")).unwrap());
        assert!(s.add_place("j", "k", &place("b")).unwrap());
        let mut a = place("a");
        a.emails = vec!["x@y.com".into()];
        s.complete_place("j", &a).unwrap();
        assert_eq!(s.pending_places("j").unwrap().len(), 1);
        let sum = s.summary("j").unwrap();
        assert_eq!((sum.places, sum.places_done, sum.with_email), (2, 1, 1));
        assert_eq!(s.places("j", -1, 0).unwrap().iter().map(|p| p.title.clone()).collect::<Vec<_>>(), ["Place a", "Place b"]);
    }

    #[test]
    fn jobs_roundtrip_and_interrupt() {
        let s = Store::in_memory().unwrap();
        let params = JobParams { keywords: vec!["x".into()], lat: 1.0, lon: 2.0, radius_m: 500.0, zoom: 15, lang: "en".into(), enrich: true, proxies: vec![], max_minutes: 10 };
        s.create_job(&JobRow { id: "j".into(), name: "n".into(), date: "d".into(), status: "running".into(), params: params.clone() }).unwrap();
        assert_eq!(s.mark_interrupted().unwrap(), 1);
        let j = s.job("j").unwrap().unwrap();
        assert_eq!((j.status.as_str(), j.params), ("interrupted", params));
        s.delete_job("j").unwrap();
        assert!(s.job("j").unwrap().is_none());
    }
}
