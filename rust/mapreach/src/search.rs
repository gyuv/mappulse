//! Google Maps search over plain HTTP with a real Chrome TLS/HTTP2
//! fingerprint (wreq), plus the per-response outcome classifier and retry
//! policy. Port of `cell-search.ts`.

use std::time::{Duration, Instant};

use serde::Serialize;
use tokio_util::sync::CancellationToken;
use wreq::{redirect, Client, Proxy};
use wreq_util::Emulation;

use crate::place::{parse_search_json, ParseError, Place};

pub const MAX_RESULTS_PER_SEARCH: usize = 100;
pub const SEARCH_ORIGIN: &str = "https://www.google.com";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Ok,
    Empty,
    Consent,
    RateLimited,
    Captcha,
    Html,
    ParseError,
    HttpError,
    Network,
    Cancelled,
}

impl Outcome {
    /// Google is pushing back on this connection.
    pub fn is_block(self) -> bool {
        matches!(self, Outcome::RateLimited | Outcome::Captcha | Outcome::Html)
    }
    pub fn is_finished(self) -> bool {
        matches!(self, Outcome::Ok | Outcome::Empty)
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Outcome::Ok => "ok",
            Outcome::Empty => "empty",
            Outcome::Consent => "consent",
            Outcome::RateLimited => "rate_limited",
            Outcome::Captcha => "captcha",
            Outcome::Html => "html",
            Outcome::ParseError => "parse_error",
            Outcome::HttpError => "http_error",
            Outcome::Network => "network",
            Outcome::Cancelled => "cancelled",
        }
    }
}

pub fn build_search_url(query: &str, lat: f64, lon: f64, zoom: u32, hl: &str) -> String {
    let pb = format!(
        "!4m12!1m3!1d3826.902183192154!2d{lon:.4}!3d{lat:.4}!2m3!1f0!2f0!3f0!3m2!1i600!2i800!4f{zoom}.0\
         !7i{MAX_RESULTS_PER_SEARCH}!8i0!10b1!12m22!1m3!18b1!30b1!34e1!2m3!5m1!6e2!20e3!4b0!10b1!12b1!13b1!16b1\
         !17m1!3e1!20m3!5e2!6b1!14b1!46m1!1b0!96b1!19m4!2m3!1i360!2i120!4i8"
    );
    let mut u = url::Url::parse(&format!("{SEARCH_ORIGIN}/search")).expect("static url");
    u.query_pairs_mut()
        .append_pair("tbm", "map")
        .append_pair("authuser", "0")
        .append_pair("hl", hl)
        .append_pair("q", query)
        .append_pair("pb", &pb);
    u.into()
}

pub struct RawResponse {
    pub status: u16,
    pub body: String,
    pub url: String,
    pub retry_after_secs: Option<u64>,
}

pub struct Classified {
    pub outcome: Outcome,
    pub places: Vec<Place>,
    pub detail: Option<String>,
}

fn lower_head(body: &str) -> String {
    body.chars().take(4000).collect::<String>().to_lowercase()
}

pub fn classify(res: &RawResponse) -> Classified {
    let fail = |outcome, detail: &str| Classified { outcome, places: vec![], detail: Some(detail.into()) };
    if res.url.contains("/sorry/") {
        return fail(Outcome::Captcha, "redirected to /sorry/");
    }
    if res.url.contains("consent.google.") {
        return fail(Outcome::Consent, "redirected to consent");
    }
    if res.status == 429 || res.status == 503 {
        return fail(Outcome::RateLimited, &format!("HTTP {}", res.status));
    }
    let head = lower_head(&res.body);
    if ["/sorry/", "unusual traffic", "g-recaptcha", "google.com/recaptcha", "automated queries"]
        .iter()
        .any(|m| head.contains(m))
    {
        return fail(Outcome::Captcha, "captcha markers in body");
    }
    if head.contains("consent.google.") || head.contains("consent.youtube.") {
        return fail(Outcome::Consent, "consent markers in body");
    }
    if !(200..300).contains(&res.status) {
        return fail(Outcome::HttpError, &format!("HTTP {}", res.status));
    }
    let trimmed = head.trim_start();
    if trimmed.starts_with("<!doctype") || trimmed.starts_with("<html") {
        return fail(Outcome::Html, "HTML instead of JSON");
    }
    let json = res.body.split_once('\n').map(|(_, j)| j.trim()).unwrap_or("");
    if json.is_empty() {
        return fail(Outcome::ParseError, "no JSON payload");
    }
    match parse_search_json(json) {
        Ok(places) if !places.is_empty() => Classified { outcome: Outcome::Ok, places, detail: None },
        Ok(_) | Err(ParseError::Empty) => Classified { outcome: Outcome::Empty, places: vec![], detail: None },
        Err(ParseError::Invalid(e)) => fail(Outcome::ParseError, &e),
    }
}

/// One Google identity: Chrome fingerprint + cookie jar + optional proxy.
#[derive(Clone)]
pub struct SearchClient {
    client: Client,
    hl: String,
}

impl SearchClient {
    pub fn new(hl: &str, proxy: Option<&str>) -> anyhow::Result<Self> {
        let mut b = Client::builder()
            .emulation(Emulation::Chrome149)
            .cookie_store(true)
            // wreq follows no redirects by default; without this a /sorry/
            // CAPTCHA redirect would look like a plain HTTP error.
            .redirect(redirect::Policy::limited(5))
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10));
        if let Some(p) = proxy {
            b = b.proxy(Proxy::all(p)?);
        }
        Ok(Self { client: b.build()?, hl: hl.to_string() })
    }

    /// Visit Maps once so Google sets its cookies (NID, consent) like a browser.
    pub async fn warm_up(&self) -> anyhow::Result<()> {
        let url = format!("{SEARCH_ORIGIN}/maps?hl={}", self.hl);
        let res = self.client.get(&url).send().await?;
        let _ = res.text().await;
        Ok(())
    }

    pub async fn get(&self, url: &str) -> anyhow::Result<RawResponse> {
        let res = self.client.get(url).send().await?;
        let status = res.status().as_u16();
        let final_url = res.uri().to_string();
        let retry_after_secs = res
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok());
        let body = res.text().await?;
        Ok(RawResponse { status, body, url: final_url, retry_after_secs })
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Attempt {
    pub outcome: Outcome,
    pub status: u16,
    pub bytes: usize,
    pub latency_ms: u64,
    pub detail: Option<String>,
}

pub struct CellResult {
    pub outcome: Outcome,
    pub places: Vec<Place>,
    pub attempts: Vec<Attempt>,
}

/// Something that can answer a search URL (real client, or a fake in tests).
pub trait Transport: Send + Sync {
    fn fetch<'a>(&'a self, url: &'a str) -> futures::future::BoxFuture<'a, anyhow::Result<RawResponse>>;
    fn warm<'a>(&'a self) -> futures::future::BoxFuture<'a, ()>;
}

impl Transport for SearchClient {
    fn fetch<'a>(&'a self, url: &'a str) -> futures::future::BoxFuture<'a, anyhow::Result<RawResponse>> {
        Box::pin(self.get(url))
    }
    fn warm<'a>(&'a self) -> futures::future::BoxFuture<'a, ()> {
        Box::pin(async move {
            let _ = self.warm_up().await;
        })
    }
}

pub struct SearchOptions<'a> {
    pub keyword: &'a str,
    pub lat: f64,
    pub lon: f64,
    pub zoom: u32,
    pub hl: &'a str,
    pub max_retries: u32,
    pub block_cooldown: Duration,
}

fn jitter(d: Duration) -> Duration {
    let f: f64 = 0.8 + rand::random::<f64>() * 0.4;
    d.mul_f64(f)
}

/// Sleep that ends early when cancelled. Returns false if cancelled.
pub async fn sleep_or_cancel(d: Duration, cancel: &CancellationToken) -> bool {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => false,
        _ = tokio::time::sleep(d) => true,
    }
}

/// Search one tile with a per-outcome retry policy. Never waits past a cancel.
pub async fn search_cell(
    t: &dyn Transport,
    o: &SearchOptions<'_>,
    cancel: &CancellationToken,
    mut on_wait: impl FnMut(Duration, Outcome),
) -> CellResult {
    let url = build_search_url(o.keyword, o.lat, o.lon, o.zoom, o.hl);
    let mut attempts = Vec::new();
    let mut consent_rewarmed = false;
    for attempt in 1..=o.max_retries + 1 {
        if cancel.is_cancelled() {
            return CellResult { outcome: Outcome::Cancelled, places: vec![], attempts };
        }
        let t0 = Instant::now();
        // Biased: a cancel always wins over a response arriving at the same
        // moment, so Pause/Stop are deterministic.
        let fetched = tokio::select! {
            biased;
            _ = cancel.cancelled() => return CellResult { outcome: Outcome::Cancelled, places: vec![], attempts },
            r = t.fetch(&url) => r,
        };
        let (cls, status, bytes, retry_after) = match fetched {
            Ok(res) => (classify(&res), res.status, res.body.len(), res.retry_after_secs),
            Err(e) => (Classified { outcome: Outcome::Network, places: vec![], detail: Some(e.to_string()) }, 0, 0, None),
        };
        attempts.push(Attempt {
            outcome: cls.outcome,
            status,
            bytes,
            latency_ms: t0.elapsed().as_millis() as u64,
            detail: cls.detail.clone(),
        });
        if cls.outcome.is_finished() {
            return CellResult { outcome: cls.outcome, places: cls.places, attempts };
        }
        if attempt > o.max_retries || cls.outcome == Outcome::ParseError {
            return CellResult { outcome: cls.outcome, places: vec![], attempts };
        }
        let wait = match cls.outcome {
            Outcome::Consent => {
                if consent_rewarmed {
                    return CellResult { outcome: Outcome::Consent, places: vec![], attempts };
                }
                consent_rewarmed = true;
                t.warm().await;
                Duration::ZERO
            }
            Outcome::RateLimited => retry_after
                .map(|s| Duration::from_secs(s.min(600)))
                .unwrap_or_else(|| jitter(Duration::from_secs(5 * 2u64.pow(attempt - 1)).min(Duration::from_secs(60)))),
            Outcome::Captcha | Outcome::Html => o.block_cooldown,
            _ => jitter(Duration::from_millis(1500 * 2u64.pow(attempt - 1)).min(Duration::from_secs(12))),
        };
        if !wait.is_zero() {
            if cls.outcome.is_block() {
                on_wait(wait, cls.outcome);
            }
            if !sleep_or_cancel(wait, cancel).await {
                return CellResult { outcome: Outcome::Cancelled, places: vec![], attempts };
            }
            if matches!(cls.outcome, Outcome::Captcha | Outcome::Html) {
                t.warm().await;
            }
        }
    }
    CellResult { outcome: Outcome::Network, places: vec![], attempts }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    /// Scripted fake Google: returns responses in order (last one repeats).
    pub struct Fake {
        pub responses: Mutex<Vec<(u16, String)>>,
        pub calls: AtomicUsize,
    }
    impl Fake {
        pub fn new(r: Vec<(u16, &str)>) -> Self {
            Self { responses: Mutex::new(r.into_iter().map(|(s, b)| (s, b.to_string())).collect()), calls: AtomicUsize::new(0) }
        }
    }
    impl Transport for Fake {
        fn fetch<'a>(&'a self, _url: &'a str) -> futures::future::BoxFuture<'a, anyhow::Result<RawResponse>> {
            let n = self.calls.fetch_add(1, Ordering::SeqCst);
            let r = self.responses.lock().unwrap();
            let (status, body) = r[n.min(r.len() - 1)].clone();
            Box::pin(async move { Ok(RawResponse { status, body, url: String::new(), retry_after_secs: Some(0) }) })
        }
        fn warm<'a>(&'a self) -> futures::future::BoxFuture<'a, ()> {
            Box::pin(async {})
        }
    }

    pub fn body_with(n: usize) -> String {
        let items: Vec<serde_json::Value> = std::iter::once(serde_json::Value::Null)
            .chain((0..n).map(|i| {
                let mut b = vec![serde_json::Value::Null; 15];
                b[9] = serde_json::json!([null, null, 25.2, 55.27]);
                b[10] = serde_json::json!(format!("0x1:0x{i:x}"));
                b[11] = serde_json::json!(format!("Biz {i}"));
                let mut item = vec![serde_json::Value::Null; 15];
                item[14] = serde_json::Value::Array(b);
                serde_json::Value::Array(item)
            }))
            .collect();
        format!(")]}}'\n{}", serde_json::json!([[null, items]]))
    }

    fn opts() -> SearchOptions<'static> {
        SearchOptions { keyword: "x", lat: 25.2, lon: 55.27, zoom: 16, hl: "en", max_retries: 3, block_cooldown: Duration::from_millis(1) }
    }

    #[test]
    fn classifier() {
        let r = |status: u16, body: &str, url: &str| classify(&RawResponse { status, body: body.into(), url: url.into(), retry_after_secs: None }).outcome;
        assert_eq!(r(200, &body_with(2), ""), Outcome::Ok);
        assert_eq!(r(200, &body_with(0), ""), Outcome::Empty);
        assert_eq!(r(429, "", ""), Outcome::RateLimited);
        assert_eq!(r(200, "", "https://www.google.com/sorry/index"), Outcome::Captcha);
        assert_eq!(r(200, "<html>Our systems have detected unusual traffic", ""), Outcome::Captcha);
        assert_eq!(r(200, "<!doctype html><form action=\"https://consent.google.com/s\">", ""), Outcome::Consent);
        assert_eq!(r(200, "<!DOCTYPE html><p>x", ""), Outcome::Html);
        assert_eq!(r(200, ")]}'\n{bad", ""), Outcome::ParseError);
        assert_eq!(r(404, "x", ""), Outcome::HttpError);
    }

    #[test]
    fn url_has_viewport_zoom_and_count() {
        let u = build_search_url("dentist", 25.2, 55.27, 17, "en");
        let d = url::Url::parse(&u).unwrap();
        let pb = d.query_pairs().find(|(k, _)| k == "pb").unwrap().1.into_owned();
        assert!(pb.contains("!2d55.2700!3d25.2000") && pb.contains("!4f17.0") && pb.contains("!7i100"));
    }

    #[tokio::test]
    async fn empty_and_parse_errors_are_not_retried() {
        let c = CancellationToken::new();
        let f = Fake::new(vec![(200, &body_with(0))]);
        assert_eq!(search_cell(&f, &opts(), &c, |_, _| {}).await.outcome, Outcome::Empty);
        assert_eq!(f.calls.load(Ordering::SeqCst), 1);
        let f = Fake::new(vec![(200, ")]}'\n{bad")]);
        assert_eq!(search_cell(&f, &opts(), &c, |_, _| {}).await.outcome, Outcome::ParseError);
        assert_eq!(f.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn retries_rate_limit_then_succeeds() {
        let c = CancellationToken::new();
        let ok = body_with(3);
        let f = Fake::new(vec![(429, ""), (200, &ok)]);
        let r = search_cell(&f, &opts(), &c, |_, _| {}).await;
        assert_eq!(r.outcome, Outcome::Ok);
        assert_eq!(r.places.len(), 3);
        assert_eq!(r.attempts.iter().map(|a| a.outcome).collect::<Vec<_>>(), vec![Outcome::RateLimited, Outcome::Ok]);
    }

    #[tokio::test]
    async fn cancel_interrupts_a_cooldown() {
        let c = CancellationToken::new();
        let f = Fake::new(vec![(200, "<html>unusual traffic")]);
        let mut o = opts();
        o.block_cooldown = Duration::from_secs(60);
        let c2 = c.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(30)).await;
            c2.cancel();
        });
        let t0 = Instant::now();
        assert_eq!(search_cell(&f, &o, &c, |_, _| {}).await.outcome, Outcome::Cancelled);
        assert!(t0.elapsed() < Duration::from_secs(2));
    }
}
