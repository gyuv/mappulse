//! Job engine: keywords → GridScanner → new places stream into enrichment
//! workers → checkpoint. Same final-state rules as the app's engine:
//! cancel → "paused"/"cancelled", Google block → "paused" (reason) for an
//! auto-resume, time limit with unfinished work → "paused", else "completed".

use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::enrich::Enricher;
use crate::events::{Emit, Event};
use crate::geo::Point;
use crate::place::Place;
use crate::scan::{GridScanner, ScanOptions};
use crate::search::SearchClient;
use crate::store::Store;

/// Website checks in parallel (cheap HTTP).
pub const ENRICH_WORKERS: usize = 8;

#[derive(Debug, Clone, PartialEq)]
pub struct Outcome {
    pub status: &'static str,
    pub reason: Option<String>,
}

pub struct RunOptions {
    /// Delay between searches (ms range); keep the default unless proxies.
    pub pace_ms: (u64, u64),
    pub block_cooldown: Duration,
    /// What a cancel means for the final status.
    pub cancel_means: &'static str,
}

impl Default for RunOptions {
    fn default() -> Self {
        Self { pace_ms: (300, 800), block_cooldown: Duration::from_secs(60), cancel_means: "paused" }
    }
}

fn log(emit: &Emit, job: &str, level: &'static str, text: String) {
    tracing::info!("{text}");
    emit(Event::Log { job_id: job.into(), level, text });
}

/// Run or resume a job from its checkpoint. Never panics; returns final state.
pub async fn run_job(store: Arc<Store>, job_id: &str, emit: Emit, cancel: CancellationToken, opts: RunOptions) -> Outcome {
    let Ok(Some(job)) = store.job(job_id) else {
        return Outcome { status: "failed", reason: Some("job not found".into()) };
    };
    let p = job.params.clone();
    let _ = store.set_job_status(job_id, "running");
    emit(Event::Status { job_id: job_id.into(), status: "running".into(), reason: None });
    let _ = store.requeue_interrupted_tiles(job_id);
    let deadline = Instant::now() + Duration::from_secs(p.max_minutes.max(1) * 60);

    let enricher = match Enricher::new() {
        Ok(e) => e,
        Err(e) => return finish(&store, job_id, &emit, "failed", Some(format!("http client: {e}"))),
    };

    // ── Enrichment workers ──────────────────────────────────────────────
    let (tx, rx) = mpsc::unbounded_channel::<(String, Place)>();
    let rx = Arc::new(tokio::sync::Mutex::new(rx));
    let mut workers = Vec::new();
    for _ in 0..ENRICH_WORKERS {
        let (rx, store, emit, cancel, enricher) = (rx.clone(), store.clone(), emit.clone(), cancel.clone(), enricher.clone());
        let (job, enrich) = (job_id.to_string(), p.enrich);
        workers.push(tokio::spawn(async move {
            loop {
                let next = { rx.lock().await.recv().await };
                let Some((_kw, mut place)) = next else { break };
                if cancel.is_cancelled() || Instant::now() > deadline {
                    continue; // stays "found": resume picks it up
                }
                if enrich && !place.website.is_empty() {
                    let r = tokio::select! {
                        biased;
                        _ = cancel.cancelled() => None,
                        r = enricher.enrich(&place.website) => Some(r),
                    };
                    let Some((site, _note)) = r else { continue };
                    place.emails = site.emails;
                    place.website_phones = site.phones;
                    place.socials = site.socials;
                    place.website_description = site.description;
                }
                let _ = store.complete_place(&job, &place);
                emit(Event::Lead {
                    job_id: job.clone(),
                    title: place.title.clone(),
                    lat: place.latitude,
                    lon: place.longitude,
                    has_email: !place.emails.is_empty(),
                    email: place.emails.first().cloned().unwrap_or_default(),
                });
            }
        }));
    }

    // Leads found in an earlier run but not yet enriched.
    if let Ok(pending) = store.pending_places(job_id) {
        if !pending.is_empty() {
            log(&emit, job_id, "info", format!("Resuming {} unfinished leads", pending.len()));
        }
        for item in pending {
            let _ = tx.send(item);
        }
    }

    // ── Keywords ────────────────────────────────────────────────────────
    let mut incomplete = false;
    let mut blocked: Option<String> = None;
    let mut proxy_idx = 0usize;
    for keyword in &p.keywords {
        if cancel.is_cancelled() || Instant::now() > deadline {
            incomplete = true;
            break;
        }
        let proxy = (!p.proxies.is_empty()).then(|| {
            proxy_idx += 1;
            p.proxies[(proxy_idx - 1) % p.proxies.len()].clone()
        });
        let client = match SearchClient::new(&p.lang, proxy.as_deref()) {
            Ok(c) => c,
            Err(e) => return finish(&store, job_id, &emit, "failed", Some(format!("proxy/client: {e}"))),
        };
        if let Err(e) = client.warm_up().await {
            log(&emit, job_id, "warn", format!("Warm-up failed: {e}"));
        }
        let txk = tx.clone();
        let kw = keyword.clone();
        let on_new = move |pl: Place| {
            let _ = txk.send((kw.clone(), pl));
        };
        let so = ScanOptions {
            job_id,
            keyword,
            center: Point { lat: p.lat, lon: p.lon },
            radius_m: p.radius_m,
            user_zoom: p.zoom,
            hl: &p.lang,
            deadline,
            block_cooldown: opts.block_cooldown,
            pace_ms: opts.pace_ms,
        };
        match GridScanner::new(so, &client, &store, &cancel, emit.clone(), &on_new).run().await {
            Ok(r) => {
                if !r.finished {
                    incomplete = true;
                }
                log(&emit, job_id, "info", format!("\"{keyword}\": {} searches, {} new places, {} unfinished tiles", r.searches, r.new_places, r.failed_tiles));
            }
            Err(b) => {
                blocked = Some(b.outcome.as_str().to_string());
                log(&emit, job_id, "error", b.to_string());
                break;
            }
        }
        if let Ok(s) = store.summary(job_id) {
            emit(Event::Counts { job_id: job_id.into(), summary: s });
        }
    }

    // Close the queue; stop workers early if we're bailing out.
    drop(tx);
    if blocked.is_some() {
        cancel.cancel();
    }
    for w in workers {
        let _ = w.await;
    }
    if let Ok(s) = store.summary(job_id) {
        if s.places_done < s.places {
            incomplete = true;
        }
        emit(Event::Counts { job_id: job_id.into(), summary: s });
    }

    if let Some(reason) = blocked {
        finish(&store, job_id, &emit, "paused", Some(reason))
    } else if cancel.is_cancelled() {
        finish(&store, job_id, &emit, opts.cancel_means, None)
    } else if incomplete {
        finish(&store, job_id, &emit, "paused", Some("time-limit".into()))
    } else {
        finish(&store, job_id, &emit, "completed", None)
    }
}

fn finish(store: &Store, job_id: &str, emit: &Emit, status: &'static str, reason: Option<String>) -> Outcome {
    let _ = store.set_job_status(job_id, status);
    emit(Event::Status { job_id: job_id.into(), status: status.into(), reason: reason.clone() });
    Outcome { status, reason }
}

/// Write every lead of a job as CSV (Excel-friendly UTF-8 BOM).
pub fn export_csv(store: &Store, job_id: &str, out: impl std::io::Write) -> anyhow::Result<usize> {
    let mut out = out;
    out.write_all("\u{feff}".as_bytes())?;
    let mut w = csv::Writer::from_writer(out);
    w.write_record([
        "title", "category", "phone", "emails", "website", "rating", "review_count", "address", "socials",
        "website_phones", "latitude", "longitude", "place_id", "cid", "link", "status", "open_hours", "description",
        "website_description",
    ])?;
    let mut n = 0;
    for offset in (0..).step_by(1000) {
        let batch = store.places(job_id, 1000, offset)?;
        if batch.is_empty() {
            break;
        }
        for p in batch {
            let hours = p.open_hours.iter().map(|(d, t)| format!("{d}: {}", t.join(", "))).collect::<Vec<_>>().join("; ");
            w.write_record([
                p.title, p.category, p.phone, p.emails.join("; "), p.website, p.rating.to_string(),
                p.review_count.to_string(), p.address, p.socials.join("; "), p.website_phones.join("; "),
                p.latitude.to_string(), p.longitude.to_string(), p.place_id, p.cid, p.link, p.status, hours,
                p.description, p.website_description,
            ])?;
            n += 1;
        }
    }
    w.flush()?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{JobParams, JobRow};

    #[test]
    fn csv_export_has_bom_header_and_rows() {
        let s = Store::in_memory().unwrap();
        let params = JobParams { keywords: vec![], lat: 0.0, lon: 0.0, radius_m: 1.0, zoom: 15, lang: "en".into(), enrich: false, proxies: vec![], max_minutes: 1 };
        s.create_job(&JobRow { id: "j".into(), name: "n".into(), date: "d".into(), status: "x".into(), params }).unwrap();
        let p = Place { title: "Café, \"Ünïcode\"".into(), data_id: "0x1:0x2".into(), emails: vec!["a@b.com".into()], ..Default::default() };
        s.add_place("j", "k", &p).unwrap();
        let mut buf = Vec::new();
        assert_eq!(export_csv(&s, "j", &mut buf).unwrap(), 1);
        let text = String::from_utf8(buf).unwrap();
        assert!(text.starts_with("\u{feff}title,category"));
        assert!(text.contains("\"Café, \"\"Ünïcode\"\"\""));
        assert!(text.contains("a@b.com"));
    }
}
