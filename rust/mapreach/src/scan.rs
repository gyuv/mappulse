//! Grid scanner: one keyword over the circle, tile by tile, every tile
//! checkpointed. Breadth → retry failed → refine dense tiles. Port of
//! `grid-scan.ts` (same rules: density re-plan, in-tile saturation, children
//! split only when they find new places, abort-aware).

use std::time::{Duration, Instant};

use tokio_util::sync::CancellationToken;

use crate::events::{Emit, Event};
use crate::geo::{self, Point, TilePlan, DENSITY_PROBE_TILES};
use crate::place::Place;
use crate::search::{search_cell, Outcome, SearchOptions, Transport, MAX_RESULTS_PER_SEARCH};
use crate::store::{KeywordPlan, Store, TileRow, FINISHED};

pub const MAX_SEARCHES_PER_KEYWORD: usize = 3000;
pub const MAX_REFINE_DEPTH: i64 = 3;
const MIN_CELL_KM: f64 = 0.05;
const MAX_TILE_ZOOM: u32 = 21;
pub const SATURATION_MIN_IN_TILE: i64 = 20;
const EARLY_BLOCK_WINDOW: usize = 5;
const MAX_CONSECUTIVE_BLOCKS: usize = 8;

#[derive(Debug, thiserror::Error)]
#[error("Google is blocking this connection ({outcome:?}): {message}")]
pub struct Blocked {
    pub outcome: Outcome,
    pub message: String,
}

pub struct ScanOptions<'a> {
    pub job_id: &'a str,
    pub keyword: &'a str,
    pub center: Point,
    pub radius_m: f64,
    pub user_zoom: u32,
    pub hl: &'a str,
    pub deadline: Instant,
    pub block_cooldown: Duration,
    /// Polite delay range between searches (ms); tests use (0, 0).
    pub pace_ms: (u64, u64),
}

#[derive(Debug, Default, PartialEq)]
pub struct ScanResult {
    pub searches: usize,
    pub new_places: usize,
    pub finished: bool,
    pub failed_tiles: usize,
}

pub struct GridScanner<'a> {
    o: ScanOptions<'a>,
    t: &'a dyn Transport,
    store: &'a Store,
    cancel: &'a CancellationToken,
    emit: Emit,
    on_new: &'a (dyn Fn(Place) + Send + Sync),
    tiles: Vec<TileRow>,
    plan: TilePlan,
    zoom_bump: u32,
    searches: usize,
    new_places: usize,
    consecutive_blocks: usize,
    slowdown: f64,
}

fn in_circle(p: &Place, center: Point, radius_m: f64) -> bool {
    p.latitude != 0.0 && geo::distance_km(center, Point { lat: p.latitude, lon: p.longitude }) * 1000.0 <= radius_m
}

impl<'a> GridScanner<'a> {
    pub fn new(
        o: ScanOptions<'a>,
        t: &'a dyn Transport,
        store: &'a Store,
        cancel: &'a CancellationToken,
        emit: Emit,
        on_new: &'a (dyn Fn(Place) + Send + Sync),
    ) -> Self {
        Self {
            o,
            t,
            store,
            cancel,
            emit,
            on_new,
            tiles: vec![],
            plan: TilePlan { grid_zoom: 0, cell_size_km: 0.0, cells: vec![] },
            zoom_bump: 0,
            searches: 0,
            new_places: 0,
            consecutive_blocks: 0,
            slowdown: 0.0,
        }
    }

    fn stopped(&self) -> bool {
        self.cancel.is_cancelled() || Instant::now() > self.o.deadline || self.searches >= MAX_SEARCHES_PER_KEYWORD
    }

    async fn pace(&self) {
        let (lo, hi) = self.o.pace_ms;
        if hi == 0 {
            return;
        }
        let lo = lo as f64 + self.slowdown * 300.0;
        let hi = hi as f64 + self.slowdown * 600.0;
        let ms = lo + rand::random::<f64>() * (hi - lo).max(0.0);
        crate::search::sleep_or_cancel(Duration::from_millis(ms as u64), self.cancel).await;
    }

    fn is_saturated(t: &TileRow) -> bool {
        t.status == "ok" && t.results as usize >= MAX_RESULTS_PER_SEARCH && t.in_tile >= SATURATION_MIN_IN_TILE
    }

    fn can_split(t: &TileRow) -> bool {
        t.depth < MAX_REFINE_DEPTH && t.zoom < MAX_TILE_ZOOM && t.size_km / 2.0 >= MIN_CELL_KM
    }

    fn persist_plan(&mut self) -> rusqlite::Result<()> {
        let kp = KeywordPlan {
            grid_zoom: self.plan.grid_zoom,
            cell_size_km: self.plan.cell_size_km,
            zoom_bump: self.zoom_bump,
            state: "base".into(),
        };
        self.store.save_plan(self.o.job_id, self.o.keyword, &kp, &self.plan.cells)?;
        self.tiles = self.store.tiles(self.o.job_id, Some(self.o.keyword))?;
        Ok(())
    }

    fn emit_plan(&self, replan: bool) {
        (self.emit)(Event::Plan {
            job_id: self.o.job_id.into(),
            keyword: self.o.keyword.into(),
            grid_zoom: self.plan.grid_zoom,
            cell_size_km: self.plan.cell_size_km,
            replan,
            tiles: self.tiles.clone(),
        });
    }

    fn update(&mut self, t: &TileRow) {
        match self.tiles.iter_mut().find(|x| x.tile == t.tile) {
            Some(x) => *x = t.clone(),
            None => self.tiles.push(t.clone()),
        }
    }

    async fn scan(&mut self, tile: TileRow) -> Result<TileRow, Blocked> {
        let mut scanning = tile.clone();
        scanning.status = "scanning".into();
        scanning.attempts = 0;
        let _ = self.store.upsert_tile(self.o.job_id, &scanning);
        (self.emit)(Event::Tile { job_id: self.o.job_id.into(), tile: scanning, saturated: false });

        let so = SearchOptions {
            keyword: self.o.keyword,
            lat: tile.lat,
            lon: tile.lon,
            zoom: tile.zoom,
            hl: self.o.hl,
            max_retries: 3,
            block_cooldown: self.o.block_cooldown,
        };
        let emit = self.emit.clone();
        let job = self.o.job_id.to_string();
        let res = search_cell(self.t, &so, self.cancel, |d, why| {
            emit(Event::Wait { job_id: job.clone(), reason: why.as_str().into(), wait_ms: d.as_millis() as u64 })
        })
        .await;
        self.searches += 1;

        let mut fresh = 0;
        for p in res.places.iter().filter(|p| in_circle(p, self.o.center, self.o.radius_m)) {
            if self.store.add_place(self.o.job_id, self.o.keyword, p).unwrap_or(false) {
                fresh += 1;
                (self.on_new)(p.clone());
            }
        }
        self.new_places += fresh;
        if res.outcome.is_block() {
            self.consecutive_blocks += 1;
            self.slowdown = (self.slowdown + 1.0).min(10.0);
        } else if res.outcome.is_finished() {
            self.consecutive_blocks = 0;
            self.slowdown = (self.slowdown - 0.25).max(0.0);
        }
        let in_tile = geo::count_in_tile(
            res.places.iter().map(|p| Point { lat: p.latitude, lon: p.longitude }),
            Point { lat: tile.lat, lon: tile.lon },
            tile.size_km,
        ) as i64;
        let last = res.attempts.last();
        let done = TileRow {
            status: if res.outcome == Outcome::Cancelled { "queued".into() } else { res.outcome.as_str().into() },
            results: res.places.len() as i64,
            new_results: fresh as i64,
            in_tile,
            attempts: res.attempts.len() as i64,
            http_status: last.map(|a| a.status as i64).unwrap_or(0),
            detail: last.and_then(|a| a.detail.clone()),
            ..tile
        };
        let _ = self.store.upsert_tile(self.o.job_id, &done);
        self.update(&done);
        (self.emit)(Event::Tile { job_id: self.o.job_id.into(), tile: done.clone(), saturated: Self::is_saturated(&done) });
        if self.consecutive_blocks >= MAX_CONSECUTIVE_BLOCKS {
            return Err(Blocked {
                outcome: res.outcome,
                message: format!("{} tiles in a row returned {}", self.consecutive_blocks, res.outcome.as_str()),
            });
        }
        Ok(done)
    }

    pub async fn run(mut self) -> Result<ScanResult, Blocked> {
        let saved = self.store.plan(self.o.job_id, self.o.keyword).ok().flatten();
        match &saved {
            Some(p) => {
                self.zoom_bump = p.zoom_bump;
                self.tiles = self.store.tiles(self.o.job_id, Some(self.o.keyword)).unwrap_or_default();
                self.plan = TilePlan {
                    grid_zoom: p.grid_zoom,
                    cell_size_km: p.cell_size_km,
                    cells: self.tiles.iter().filter(|t| t.phase == "base").map(|t| Point { lat: t.lat, lon: t.lon }).collect(),
                };
            }
            None => {
                self.plan = geo::plan_base_tiles(self.o.center, self.o.radius_m, self.o.user_zoom);
                let _ = self.persist_plan();
            }
        }
        self.emit_plan(false);
        if saved.as_ref().is_some_and(|p| p.state == "done") {
            return Ok(ScanResult { finished: true, ..Default::default() });
        }

        // ── Phase 1: breadth (with density re-plan) ─────────────────────
        let mut failed: Vec<TileRow> = vec![];
        let mut can_replan = self.tiles.iter().all(|t| !FINISHED.contains(&t.status.as_str()));
        let (mut scanned, mut blocks_in_window, mut probe_saturated) = (0usize, 0usize, 0usize);
        let mut i = 0;
        while i < self.tiles.len() {
            if self.stopped() {
                break;
            }
            let t = self.tiles[i].clone();
            i += 1;
            if t.phase != "base" || FINISHED.contains(&t.status.as_str()) {
                continue;
            }
            let done = self.scan(t).await?;
            scanned += 1;
            let outcome_block = matches!(done.status.as_str(), "rate_limited" | "captcha" | "html");
            if scanned <= EARLY_BLOCK_WINDOW && outcome_block {
                blocks_in_window += 1;
            }
            if scanned == EARLY_BLOCK_WINDOW && blocks_in_window == EARLY_BLOCK_WINDOW {
                return Err(Blocked { outcome: Outcome::RateLimited, message: format!("the first {EARLY_BLOCK_WINDOW} searches were blocked") });
            }
            if !FINISHED.contains(&done.status.as_str()) && done.status != "queued" {
                failed.push(done.clone());
            }
            if Self::is_saturated(&done) && scanned <= DENSITY_PROBE_TILES {
                probe_saturated += 1;
            }
            if can_replan && scanned == DENSITY_PROBE_TILES {
                can_replan = false;
                if let Some(finer) = geo::density_replan(&self.plan, self.o.center, self.o.radius_m, self.o.user_zoom, self.zoom_bump, probe_saturated) {
                    self.zoom_bump += 1;
                    (self.emit)(Event::Log {
                        job_id: self.o.job_id.into(),
                        level: "warn",
                        text: format!("Dense area: switching to z{} ({} tiles)", finer.grid_zoom, finer.cells.len()),
                    });
                    self.plan = finer;
                    let _ = self.persist_plan();
                    self.emit_plan(true);
                    failed.clear();
                    (scanned, blocks_in_window, probe_saturated, i) = (0, 0, 0, 0);
                    can_replan = true;
                }
            }
            self.pace().await;
        }

        // ── Phase 2: retry failed base tiles once ───────────────────────
        for t in failed {
            if self.stopped() {
                break;
            }
            self.pace().await;
            self.scan(t).await?;
        }

        // ── Phase 3: refine dense tiles (resumable) ─────────────────────
        let has_children = |tiles: &[TileRow], t: &TileRow| tiles.iter().any(|c| c.parent == Some(t.tile));
        let mut stack: Vec<TileRow> = self
            .tiles
            .iter()
            .filter(|t| Self::is_saturated(t) && Self::can_split(t) && !has_children(&self.tiles, t))
            .cloned()
            .collect();
        let pending: Vec<TileRow> =
            self.tiles.iter().filter(|t| t.phase == "refine" && !FINISHED.contains(&t.status.as_str())).cloned().collect();
        for c in pending {
            if self.stopped() {
                break;
            }
            self.pace().await;
            let done = self.scan(c).await?;
            if Self::is_saturated(&done) && Self::can_split(&done) && done.new_results > 0 {
                stack.push(done);
            }
        }
        while let Some(parent) = stack.pop() {
            if self.stopped() {
                break;
            }
            let mut next = self.tiles.iter().map(|t| t.tile).max().unwrap_or(0);
            let children: Vec<TileRow> = geo::subdivide(Point { lat: parent.lat, lon: parent.lon }, parent.zoom, parent.size_km)
                .into_iter()
                .map(|(p, zoom, size_km)| {
                    next += 1;
                    TileRow {
                        keyword: self.o.keyword.into(),
                        tile: next,
                        parent: Some(parent.tile),
                        phase: "refine".into(),
                        depth: parent.depth + 1,
                        lat: p.lat,
                        lon: p.lon,
                        zoom,
                        size_km,
                        status: "queued".into(),
                        results: 0,
                        new_results: 0,
                        in_tile: 0,
                        attempts: 0,
                        http_status: 0,
                        detail: None,
                    }
                })
                .collect();
            for c in &children {
                let _ = self.store.upsert_tile(self.o.job_id, c);
                self.update(c);
            }
            for c in children {
                if self.stopped() {
                    break;
                }
                self.pace().await;
                let done = self.scan(c).await?;
                if Self::is_saturated(&done) && Self::can_split(&done) && done.new_results > 0 {
                    stack.push(done);
                }
            }
        }

        let failed_tiles = self.tiles.iter().filter(|t| !FINISHED.contains(&t.status.as_str())).count();
        let finished = !self.stopped() && failed_tiles == 0;
        if finished {
            let _ = self.store.set_plan_state(self.o.job_id, self.o.keyword, "done");
        }
        Ok(ScanResult { searches: self.searches, new_places: self.new_places, finished, failed_tiles })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::RawResponse;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    const C: Point = Point { lat: 25.2, lon: 55.27 };
    type Respond = dyn Fn(f64, f64, u32, usize) -> (u16, String) + Send + Sync;

    struct FakeGoogle {
        respond: Box<Respond>,
        calls: AtomicUsize,
        cancel_at: Option<(usize, CancellationToken)>,
    }
    impl Transport for FakeGoogle {
        fn fetch<'a>(&'a self, url: &'a str) -> futures::future::BoxFuture<'a, anyhow::Result<RawResponse>> {
            let n = self.calls.fetch_add(1, Ordering::SeqCst);
            let u = url::Url::parse(url).unwrap();
            let pb = u.query_pairs().find(|(k, _)| k == "pb").unwrap().1.into_owned();
            let num = |tag: &str| -> f64 {
                let s = pb.split(tag).nth(1).unwrap();
                s[..s.find('!').unwrap()].parse().unwrap()
            };
            let (lon, lat, zoom) = (num("!2d"), num("!3d"), num("!4f") as u32);
            if let Some((at, c)) = &self.cancel_at {
                if n + 1 == *at {
                    c.cancel();
                }
            }
            let (status, body) = (self.respond)(lat, lon, zoom, n);
            Box::pin(async move { Ok(RawResponse { status, body, url: String::new(), retry_after_secs: Some(0) }) })
        }
        fn warm<'a>(&'a self) -> futures::future::BoxFuture<'a, ()> {
            Box::pin(async {})
        }
    }

    fn body(lat: f64, lon: f64, n: usize, seed: &str) -> String {
        let items: Vec<serde_json::Value> = std::iter::once(serde_json::Value::Null)
            .chain((0..n).map(|i| {
                let mut b = vec![serde_json::Value::Null; 15];
                b[9] = serde_json::json!([null, null, lat + (i % 10) as f64 * 0.0001, lon + (i / 10) as f64 * 0.0001]);
                b[10] = serde_json::json!(format!("0x{seed}:0x{i:x}"));
                b[11] = serde_json::json!(format!("Biz {seed}-{i}"));
                let mut item = vec![serde_json::Value::Null; 15];
                item[14] = serde_json::Value::Array(b);
                serde_json::Value::Array(item)
            }))
            .collect();
        format!(")]}}'\n{}", serde_json::json!([[null, items]]))
    }

    async fn run(store: &Store, g: &FakeGoogle, radius_m: f64, user_zoom: u32, cancel: &CancellationToken) -> (Result<ScanResult, Blocked>, Vec<Place>) {
        let found = Arc::new(Mutex::new(vec![]));
        let f2 = found.clone();
        let on_new = move |p: Place| f2.lock().unwrap().push(p);
        let o = ScanOptions {
            job_id: "job",
            keyword: "dentist",
            center: C,
            radius_m,
            user_zoom,
            hl: "en",
            deadline: Instant::now() + Duration::from_secs(60),
            block_cooldown: Duration::from_millis(1),
            pace_ms: (0, 0),
        };
        let r = GridScanner::new(o, g, store, cancel, Arc::new(|_| {}), &on_new).run().await;
        let v = found.lock().unwrap().clone();
        (r, v)
    }

    fn g(f: impl Fn(f64, f64, u32, usize) -> (u16, String) + Send + Sync + 'static) -> FakeGoogle {
        FakeGoogle { respond: Box::new(f), calls: AtomicUsize::new(0), cancel_at: None }
    }

    #[tokio::test]
    async fn scans_once_dedupes_and_finishes() {
        let s = Store::in_memory().unwrap();
        let fake = g(|_, _, _, _| (200, body(C.lat, C.lon, 5, "aa")));
        let (r, found) = run(&s, &fake, 600.0, 15, &CancellationToken::new()).await;
        let r = r.unwrap();
        assert!(r.finished);
        assert_eq!(fake.calls.load(Ordering::SeqCst), s.tiles("job", None).unwrap().len());
        assert_eq!(found.len(), 5);
        let (again, _) = run(&s, &fake, 600.0, 15, &CancellationToken::new()).await;
        assert_eq!(again.unwrap().searches, 0);
    }

    #[tokio::test]
    async fn resumes_without_rescanning() {
        let s = Store::in_memory().unwrap();
        let cancel = CancellationToken::new();
        let mut first = g(|_, _, _, n| (200, body(C.lat, C.lon, 2, &format!("t{n}"))));
        first.cancel_at = Some((3, cancel.clone()));
        let (r, _) = run(&s, &first, 600.0, 15, &cancel).await;
        assert!(!r.unwrap().finished);
        let total = s.tiles("job", None).unwrap().len();
        let done = s.tiles("job", None).unwrap().iter().filter(|t| t.status == "ok").count();
        assert_eq!(done, 2, "in-flight search at cancel stays queued");
        let second = g(|_, _, _, n| (200, body(C.lat, C.lon, 2, &format!("r{n}"))));
        let (r, _) = run(&s, &second, 600.0, 15, &CancellationToken::new()).await;
        assert!(r.unwrap().finished);
        assert_eq!(second.calls.load(Ordering::SeqCst), total - done);
    }

    #[tokio::test]
    async fn blocked_first_tiles() {
        let s = Store::in_memory().unwrap();
        let fake = g(|_, _, _, _| (429, String::new()));
        let (r, _) = run(&s, &fake, 2000.0, 15, &CancellationToken::new()).await;
        assert!(r.is_err());
        assert!(s.tiles("job", None).unwrap().iter().any(|t| t.status == "rate_limited"));
    }

    #[tokio::test]
    async fn replans_when_dense() {
        let s = Store::in_memory().unwrap();
        let fake = g(|lat, lon, zoom, n| (200, body(lat, lon, if zoom <= 16 { 100 } else { 3 }, &format!("z{zoom}c{n}"))));
        run(&s, &fake, 1500.0, 15, &CancellationToken::new()).await.0.unwrap();
        let p = s.plan("job", "dentist").unwrap().unwrap();
        assert_eq!((p.grid_zoom, p.zoom_bump), (17, 1));
    }

    #[tokio::test]
    async fn no_refine_when_results_lie_outside_tile() {
        let s = Store::in_memory().unwrap();
        let fake = g(|lat, lon, _, n| (200, body(lat + 0.014, lon + 0.014, 100, &format!("far{n}"))));
        let r = run(&s, &fake, 500.0, 16, &CancellationToken::new()).await.0.unwrap();
        assert!(r.finished);
        assert!(s.tiles("job", None).unwrap().iter().all(|t| t.phase == "base"));
    }

    #[tokio::test]
    async fn refines_dense_centre_tile() {
        let s = Store::in_memory().unwrap();
        let fake = g(|lat, lon, zoom, n| {
            let centre = (lat - C.lat).abs() < 0.002 && (lon - C.lon).abs() < 0.002 && zoom == 17;
            (200, body(lat, lon, if centre { 100 } else { 1 }, &format!("c{n}z{zoom}")))
        });
        let r = run(&s, &fake, 500.0, 16, &CancellationToken::new()).await.0.unwrap();
        assert!(r.finished);
        let kids: Vec<TileRow> = s.tiles("job", None).unwrap().into_iter().filter(|t| t.phase == "refine").collect();
        assert_eq!(kids.len(), 4);
        assert!(kids.iter().all(|k| k.zoom == 18 && k.status == "ok"));
    }
}
