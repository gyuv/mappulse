//! Plugin contracts and the built-in exporters — the Rust side of
//! `app/src/main/plugins/` (types.ts, lead.ts, exporters/*.ts), so both
//! engines share one design:
//!
//! * every plugin declares [`PluginMeta`] (id, kind, licence, platforms);
//! * an [`Exporter`] is either a `File` target (needs a path) or a `Remote`
//!   target (needs config), validates its config before running, and reads
//!   leads page by page from the checkpoint store ([`LeadSource`]);
//! * remote exporters send the compact [`Lead`], never the full [`Place`].
//!
//! The HTTP transport is not abstracted again here: `search::Transport`
//! already is the seam, and [`SearchClient`](crate::search::SearchClient)
//! (wreq, Chrome emulation) is listed as the `wreq` HTTP-client plugin.

use std::collections::BTreeMap;
use std::future::Future;
use std::io::Write;
use std::path::PathBuf;
use std::pin::Pin;
use std::time::Duration;

use hmac::{Hmac, Mac};
use serde::Serialize;
use serde_json::Value;
use sha2::Sha256;

use crate::place::Place;
use crate::store::Store;

// ─── Metadata ───────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PluginKind {
    HttpClient,
    BrowserEngine,
    Exporter,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Darwin,
    Win32,
    Linux,
}

pub const ALL_PLATFORMS: &[Platform] = &[Platform::Darwin, Platform::Win32, Platform::Linux];

impl Platform {
    pub fn current() -> Platform {
        if cfg!(target_os = "macos") {
            Platform::Darwin
        } else if cfg!(windows) {
            Platform::Win32
        } else {
            Platform::Linux
        }
    }
}

/// Mirrors `PluginMeta` in types.ts (serialised camelCase).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginMeta {
    pub id: &'static str,
    pub kind: PluginKind,
    pub name: &'static str,
    pub description: &'static str,
    pub licence: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub homepage: Option<&'static str>,
    pub platforms: &'static [Platform],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub licence_warning: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PluginStatus {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl PluginStatus {
    pub fn ok() -> Self {
        Self {
            available: true,
            reason: None,
        }
    }
}

pub trait Plugin: Send + Sync {
    fn meta(&self) -> PluginMeta;
    /// Cheap check (no network): can it run here?
    fn status(&self) -> PluginStatus {
        let m = self.meta();
        if m.platforms.contains(&Platform::current()) {
            PluginStatus::ok()
        } else {
            PluginStatus {
                available: false,
                reason: Some(format!("Not available on {:?}", Platform::current())),
            }
        }
    }
}

/// Serialisable view (`plugins --json`), like `PluginInfo` in types.ts.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    #[serde(flatten)]
    pub meta: PluginMeta,
    pub status: PluginStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<ExportTarget>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_extension: Option<&'static str>,
}

// ─── Compact lead (lead.ts) ─────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Person {
    pub name: String,
    pub title: String,
}

/// Same field names and order as `Lead` in app/src/main/plugins/lead.ts.
/// Fields the Rust engine doesn't collect yet (structured address, people,
/// phone type) are empty, exactly as the TS side emits them when unknown.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lead {
    pub place_id: String,
    pub data_id: String,
    pub name: String,
    pub category: String,
    pub categories: Vec<String>,
    pub address: String,
    pub city: String,
    pub state: String,
    pub postal_code: String,
    pub country: String,
    pub phone: String,
    pub phone_type: String,
    pub website: String,
    pub domain: String,
    pub emails: Vec<String>,
    pub website_phones: Vec<String>,
    pub socials: Vec<String>,
    pub people: Vec<Person>,
    pub rating: f64,
    pub review_count: u64,
    pub latitude: f64,
    pub longitude: f64,
    pub status: String,
    pub price_range: String,
    pub maps_url: String,
    pub description: String,
}

/// Host without `www.`, accepting URLs with or without a scheme.
pub fn website_domain(url: &str) -> String {
    if url.is_empty() {
        return String::new();
    }
    let full = if url.to_ascii_lowercase().starts_with("http://")
        || url.to_ascii_lowercase().starts_with("https://")
    {
        url.to_string()
    } else {
        format!("https://{url}")
    };
    url::Url::parse(&full)
        .ok()
        .and_then(|u| {
            u.host_str()
                .map(|h| h.strip_prefix("www.").unwrap_or(h).to_string())
        })
        .unwrap_or_default()
}

impl From<&Place> for Lead {
    fn from(p: &Place) -> Self {
        Lead {
            place_id: p.place_id.clone(),
            data_id: p.data_id.clone(),
            name: p.title.clone(),
            category: p.category.clone(),
            categories: p.categories.clone(),
            address: p.address.clone(),
            city: String::new(),
            state: String::new(),
            postal_code: String::new(),
            country: String::new(),
            phone: p.phone.clone(),
            phone_type: "unknown".into(),
            website: p.website.clone(),
            domain: website_domain(&p.website),
            emails: p.emails.clone(),
            website_phones: p.website_phones.clone(),
            socials: p.socials.clone(),
            people: Vec::new(),
            rating: p.rating,
            review_count: p.review_count,
            latitude: p.latitude,
            longitude: p.longitude,
            status: p.status.clone(),
            price_range: p.price_range.clone(),
            maps_url: p.link.clone(),
            description: if p.website_description.is_empty() {
                p.description.clone()
            } else {
                p.website_description.clone()
            },
        }
    }
}

// ─── Exporter contract ──────────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportTarget {
    File,
    Remote,
}

/// Exporter settings (string/number/bool values), like `ExporterConfig`.
pub type Config = BTreeMap<String, Value>;

fn cfg_str(c: &Config, k: &str) -> String {
    match c.get(k) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// A job's leads, read in pages so a large job never sits in memory.
pub struct LeadSource<'a> {
    pub store: &'a Store,
    pub job_id: String,
    pub job_name: String,
    pub total: usize,
}

impl<'a> LeadSource<'a> {
    pub fn new(store: &'a Store, job_id: &str) -> anyhow::Result<Self> {
        let job = store
            .job(job_id)?
            .ok_or_else(|| anyhow::anyhow!("no job {job_id}"))?;
        let total = store.summary(job_id)?.places as usize;
        Ok(Self {
            store,
            job_id: job_id.into(),
            job_name: job.name,
            total,
        })
    }

    /// Visit the leads `size` at a time, in discovery order.
    pub fn for_each_batch(
        &self,
        size: usize,
        mut f: impl FnMut(Vec<Place>) -> anyhow::Result<()>,
    ) -> anyhow::Result<()> {
        let size = size.max(1) as i64;
        let mut offset = 0;
        loop {
            let batch = self.store.places(&self.job_id, size, offset)?;
            let n = batch.len() as i64;
            if n == 0 {
                return Ok(());
            }
            f(batch)?;
            if n < size {
                return Ok(());
            }
            offset += size;
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct ExportContext {
    pub config: Config,
    /// Destination for `File` exporters.
    pub file_path: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExportResult {
    pub exported: usize,
    /// File path or remote host the leads went to.
    pub location: String,
}

pub type ExportFuture<'a> = Pin<Box<dyn Future<Output = anyhow::Result<ExportResult>> + Send + 'a>>;

pub trait Exporter: Plugin {
    fn target(&self) -> ExportTarget;
    fn file_extension(&self) -> Option<&'static str> {
        None
    }
    /// A user-facing error, or `None` when the config is usable.
    fn validate(&self, _config: &Config) -> Option<String> {
        None
    }
    fn export<'a>(&'a self, source: &'a LeadSource<'a>, ctx: &'a ExportContext)
    -> ExportFuture<'a>;
}

fn open_file(ctx: &ExportContext) -> anyhow::Result<(std::io::BufWriter<std::fs::File>, String)> {
    let path = ctx
        .file_path
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("No destination file chosen."))?;
    Ok((
        std::io::BufWriter::new(std::fs::File::create(path)?),
        path.display().to_string(),
    ))
}

// ─── File exporters ─────────────────────────────────────────────────────────

pub struct CsvExporter;

impl Plugin for CsvExporter {
    fn meta(&self) -> PluginMeta {
        PluginMeta {
            id: "csv",
            kind: PluginKind::Exporter,
            name: "CSV file",
            description: "The engine's CSV columns, UTF-8 with BOM so Excel opens accented text correctly.",
            licence: "built-in",
            homepage: None,
            platforms: ALL_PLATFORMS,
            licence_warning: None,
        }
    }
}

impl Exporter for CsvExporter {
    fn target(&self) -> ExportTarget {
        ExportTarget::File
    }
    fn file_extension(&self) -> Option<&'static str> {
        Some("csv")
    }
    fn export<'a>(
        &'a self,
        source: &'a LeadSource<'a>,
        ctx: &'a ExportContext,
    ) -> ExportFuture<'a> {
        Box::pin(async move {
            let (out, location) = open_file(ctx)?;
            let exported = crate::engine::export_csv(source.store, &source.job_id, out)?;
            Ok(ExportResult { exported, location })
        })
    }
}

/// JSON array of compact leads, laid out like the TS exporter (`[\n`, one
/// lead per line separated by `,\n`, `\n]\n`).
pub fn write_json(source: &LeadSource<'_>, mut out: impl Write) -> anyhow::Result<usize> {
    out.write_all(b"[\n")?;
    let mut n = 0;
    source.for_each_batch(1000, |batch| {
        for p in &batch {
            if n > 0 {
                out.write_all(b",\n")?;
            }
            serde_json::to_writer(&mut out, &Lead::from(p))?;
            n += 1;
        }
        Ok(())
    })?;
    out.write_all(b"\n]\n")?;
    out.flush()?;
    Ok(n)
}

/// One full place per line (the engine's own `Place` serialisation).
pub fn write_ndjson(source: &LeadSource<'_>, mut out: impl Write) -> anyhow::Result<usize> {
    let mut n = 0;
    source.for_each_batch(1000, |batch| {
        for p in &batch {
            serde_json::to_writer(&mut out, p)?;
            out.write_all(b"\n")?;
            n += 1;
        }
        Ok(())
    })?;
    out.flush()?;
    Ok(n)
}

pub struct JsonExporter;

impl Plugin for JsonExporter {
    fn meta(&self) -> PluginMeta {
        PluginMeta {
            id: "json",
            kind: PluginKind::Exporter,
            name: "JSON file",
            description: "An array of compact lead objects (name, contact details, socials, rating, coordinates).",
            licence: "built-in",
            homepage: None,
            platforms: ALL_PLATFORMS,
            licence_warning: None,
        }
    }
}

impl Exporter for JsonExporter {
    fn target(&self) -> ExportTarget {
        ExportTarget::File
    }
    fn file_extension(&self) -> Option<&'static str> {
        Some("json")
    }
    fn export<'a>(
        &'a self,
        source: &'a LeadSource<'a>,
        ctx: &'a ExportContext,
    ) -> ExportFuture<'a> {
        Box::pin(async move {
            let (out, location) = open_file(ctx)?;
            Ok(ExportResult {
                exported: write_json(source, out)?,
                location,
            })
        })
    }
}

pub struct NdjsonExporter;

impl Plugin for NdjsonExporter {
    fn meta(&self) -> PluginMeta {
        PluginMeta {
            id: "ndjson",
            kind: PluginKind::Exporter,
            name: "NDJSON file",
            description: "One full lead per line, for jq, BigQuery, DuckDB or a data pipeline.",
            licence: "built-in",
            homepage: None,
            platforms: ALL_PLATFORMS,
            licence_warning: None,
        }
    }
}

impl Exporter for NdjsonExporter {
    fn target(&self) -> ExportTarget {
        ExportTarget::File
    }
    fn file_extension(&self) -> Option<&'static str> {
        Some("ndjson")
    }
    fn export<'a>(
        &'a self,
        source: &'a LeadSource<'a>,
        ctx: &'a ExportContext,
    ) -> ExportFuture<'a> {
        Box::pin(async move {
            let (out, location) = open_file(ctx)?;
            Ok(ExportResult {
                exported: write_ndjson(source, out)?,
                location,
            })
        })
    }
}

// ─── Webhook ────────────────────────────────────────────────────────────────

/// `sha256=<hex(HMAC-SHA256(secret, body))>` — the `X-Leads-Signature` value,
/// identical to `signPayload` in webhook.ts.
pub fn sign_payload(secret: &str, body: &[u8]) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(body);
    let digest = mac.finalize().into_bytes();
    let mut hex = String::with_capacity(7 + digest.len() * 2);
    hex.push_str("sha256=");
    for b in digest {
        hex.push_str(&format!("{b:02x}"));
    }
    hex
}

#[derive(Serialize)]
struct WebhookJob<'a> {
    id: &'a str,
    name: &'a str,
    total: usize,
}

#[derive(Serialize)]
struct WebhookBody<'a> {
    source: &'static str,
    job: WebhookJob<'a>,
    batch: usize,
    leads: Vec<Lead>,
}

/// Raw body of one webhook request (same shape as webhook.ts).
pub fn webhook_body(
    source: &LeadSource<'_>,
    batch: usize,
    places: &[Place],
) -> anyhow::Result<Vec<u8>> {
    Ok(serde_json::to_vec(&WebhookBody {
        source: "google-maps-leads-scraper",
        job: WebhookJob {
            id: &source.job_id,
            name: &source.job_name,
            total: source.total,
        },
        batch,
        leads: places.iter().map(Lead::from).collect(),
    })?)
}

pub struct WebhookExporter;

impl WebhookExporter {
    fn batch_size(c: &Config) -> Result<usize, String> {
        let n = match c.get("batchSize") {
            None | Some(Value::Null) => 100.0,
            Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
            Some(Value::String(s)) if s.is_empty() => 100.0,
            Some(Value::String(s)) => s.parse().unwrap_or(f64::NAN),
            _ => f64::NAN,
        };
        if n.is_finite() && (1.0..=1000.0).contains(&n) {
            Ok(n as usize)
        } else {
            Err("Leads per request must be 1–1000".into())
        }
    }

    /// POST with the same retry policy as exporters/http.ts: retry network
    /// errors, 429 (honouring Retry-After) and 5xx; never retry other 4xx.
    async fn post(
        client: &wreq::Client,
        url: &str,
        body: Vec<u8>,
        headers: &[(String, String)],
    ) -> anyhow::Result<()> {
        const RETRIES: u32 = 4;
        for attempt in 0..=RETRIES {
            let mut req = client
                .post(url)
                .header("Content-Type", "application/json")
                .header("Accept", "application/json");
            for (k, v) in headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let backoff = Duration::from_millis((1000u64 << attempt).min(15_000));
            match req.body(body.clone()).send().await {
                Err(e) if attempt < RETRIES => {
                    tracing::debug!("webhook send failed ({e}); retrying");
                    tokio::time::sleep(backoff).await;
                }
                Err(e) => return Err(e.into()),
                Ok(res) => {
                    let status = res.status().as_u16();
                    if (200..300).contains(&status) {
                        return Ok(());
                    }
                    let retry_after = res
                        .headers()
                        .get("retry-after")
                        .and_then(|v| v.to_str().ok())
                        .and_then(|v| v.parse::<u64>().ok())
                        .filter(|s| *s > 0);
                    let text = res.text().await.unwrap_or_default();
                    let retryable = status == 429 || status >= 500;
                    if !retryable || attempt == RETRIES {
                        let host = url::Url::parse(url)
                            .ok()
                            .and_then(|u| u.host_str().map(str::to_string))
                            .unwrap_or_default();
                        anyhow::bail!(
                            "{status} from {host}: {}",
                            text.chars().take(300).collect::<String>()
                        );
                    }
                    tokio::time::sleep(
                        retry_after
                            .map(|s| Duration::from_secs(s.min(60)))
                            .unwrap_or(backoff),
                    )
                    .await;
                }
            }
        }
        unreachable!("loop returns on the last attempt")
    }
}

impl Plugin for WebhookExporter {
    fn meta(&self) -> PluginMeta {
        PluginMeta {
            id: "webhook",
            kind: PluginKind::Exporter,
            name: "Webhook",
            description: "POST leads as JSON batches to any URL — Zapier, Make, n8n or your own API. Optional HMAC signature.",
            licence: "built-in",
            homepage: None,
            platforms: ALL_PLATFORMS,
            licence_warning: None,
        }
    }
}

impl Exporter for WebhookExporter {
    fn target(&self) -> ExportTarget {
        ExportTarget::Remote
    }
    fn validate(&self, c: &Config) -> Option<String> {
        let url = cfg_str(c, "url").to_ascii_lowercase();
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return Some("Webhook URL must start with http:// or https://".into());
        }
        Self::batch_size(c).err()
    }
    fn export<'a>(
        &'a self,
        source: &'a LeadSource<'a>,
        ctx: &'a ExportContext,
    ) -> ExportFuture<'a> {
        Box::pin(async move {
            if let Some(e) = self.validate(&ctx.config) {
                anyhow::bail!("Webhook: {e}");
            }
            let url = cfg_str(&ctx.config, "url");
            let secret = cfg_str(&ctx.config, "secret");
            let auth = cfg_str(&ctx.config, "authHeader");
            let size = Self::batch_size(&ctx.config).map_err(anyhow::Error::msg)?;
            let client = wreq::Client::builder()
                .timeout(Duration::from_secs(30))
                .build()?;

            // Bodies are built from the store synchronously, then sent: the
            // store's connection guard must not be held across an await.
            let mut bodies = Vec::new();
            let mut batch_no = 0;
            source.for_each_batch(size, |batch| {
                batch_no += 1;
                bodies.push((batch.len(), webhook_body(source, batch_no, &batch)?));
                Ok(())
            })?;
            let mut sent = 0;
            for (n, body) in bodies {
                let mut headers = Vec::new();
                if !secret.is_empty() {
                    headers.push((
                        "X-Leads-Signature".to_string(),
                        sign_payload(&secret, &body),
                    ));
                }
                if !auth.is_empty() {
                    headers.push(("Authorization".to_string(), auth.clone()));
                }
                Self::post(&client, &url, body, &headers).await?;
                sent += n;
            }
            let host = url::Url::parse(&url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
                .unwrap_or(url);
            Ok(ExportResult {
                exported: sent,
                location: host,
            })
        })
    }
}

// ─── HTTP client plugin (metadata for the existing wreq transport) ──────────

/// The search transport the engine already uses (`search::SearchClient`).
pub struct WreqClient;

impl Plugin for WreqClient {
    fn meta(&self) -> PluginMeta {
        PluginMeta {
            id: "wreq",
            kind: PluginKind::HttpClient,
            name: "wreq (Chrome TLS emulation)",
            description: "BoringSSL client emulating Chrome's TLS, HTTP/2 and header fingerprint. Used for every Google search.",
            licence: "Apache-2.0",
            homepage: Some("https://github.com/0x676e67/wreq"),
            platforms: ALL_PLATFORMS,
            licence_warning: None,
        }
    }
}

// ─── Registry ───────────────────────────────────────────────────────────────

pub fn exporters() -> Vec<Box<dyn Exporter>> {
    vec![
        Box::new(CsvExporter),
        Box::new(JsonExporter),
        Box::new(NdjsonExporter),
        Box::new(WebhookExporter),
    ]
}

pub fn get_exporter(id: &str) -> Option<Box<dyn Exporter>> {
    exporters().into_iter().find(|e| e.meta().id == id)
}

pub fn list_plugins() -> Vec<PluginInfo> {
    let mut out = vec![PluginInfo {
        meta: WreqClient.meta(),
        status: WreqClient.status(),
        target: None,
        file_extension: None,
    }];
    out.extend(exporters().iter().map(|e| PluginInfo {
        meta: e.meta(),
        status: e.status(),
        target: Some(e.target()),
        file_extension: e.file_extension(),
    }));
    out
}

/// Validate and run an exporter (shared by the CLI and a future desktop shell).
pub async fn run_export(
    id: &str,
    source: &LeadSource<'_>,
    ctx: &ExportContext,
) -> anyhow::Result<ExportResult> {
    let ex = get_exporter(id)
        .ok_or_else(|| anyhow::anyhow!("Unknown exporter \"{id}\" (see `mapreach plugins`)"))?;
    let name = ex.meta().name;
    let st = ex.status();
    if !st.available {
        anyhow::bail!("{name} is unavailable: {}", st.reason.unwrap_or_default());
    }
    if let Some(e) = ex.validate(&ctx.config) {
        anyhow::bail!("{name}: {e}");
    }
    if ex.target() == ExportTarget::File && ctx.file_path.is_none() {
        anyhow::bail!("{name} needs a destination file.");
    }
    if source.total == 0 {
        anyhow::bail!("This job has no leads to export yet.");
    }
    ex.export(source, ctx).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{JobParams, JobRow};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn store_with(places: &[Place]) -> Store {
        let s = Store::in_memory().unwrap();
        let params = JobParams {
            keywords: vec![],
            lat: 0.0,
            lon: 0.0,
            radius_m: 1.0,
            zoom: 15,
            lang: "en".into(),
            enrich: false,
            proxies: vec![],
            max_minutes: 1,
        };
        s.create_job(&JobRow {
            id: "j1".into(),
            name: "Cafés".into(),
            date: "d".into(),
            status: "completed".into(),
            params,
        })
        .unwrap();
        for p in places {
            s.add_place("j1", "cafe", p).unwrap();
        }
        s
    }

    fn place(i: usize) -> Place {
        Place {
            title: format!("Café {i}"),
            data_id: format!("0x1:0x{i:x}"),
            website: "https://www.example.com/contact".into(),
            emails: vec![format!("hi{i}@example.com")],
            rating: 4.5,
            review_count: 12,
            link: format!("https://maps.google.com/?cid={i}"),
            description: "from google".into(),
            ..Default::default()
        }
    }

    #[test]
    fn lead_mapping_matches_ts_field_names() {
        let lead = Lead::from(&place(1));
        assert_eq!(lead.name, "Café 1");
        assert_eq!(lead.domain, "example.com");
        assert_eq!(lead.maps_url, "https://maps.google.com/?cid=1");
        assert_eq!(lead.description, "from google");
        assert_eq!(lead.phone_type, "unknown");
        let v = serde_json::to_value(&lead).unwrap();
        let keys: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
        for k in [
            "placeId",
            "dataId",
            "postalCode",
            "phoneType",
            "websitePhones",
            "reviewCount",
            "priceRange",
            "mapsUrl",
        ] {
            assert!(keys.contains(&k), "missing {k}");
        }
        assert_eq!(website_domain("Example.org/x"), "example.org");
        assert_eq!(website_domain(""), "");
        let mut p = place(2);
        p.website_description = "from site".into();
        assert_eq!(Lead::from(&p).description, "from site");
    }

    #[test]
    fn json_and_ndjson_output() {
        let s = store_with(&[place(1), place(2)]);
        let src = LeadSource::new(&s, "j1").unwrap();
        assert_eq!(src.total, 2);

        let mut buf = Vec::new();
        assert_eq!(write_json(&src, &mut buf).unwrap(), 2);
        let text = String::from_utf8(buf).unwrap();
        assert!(text.starts_with("[\n{") && text.ends_with("}\n]\n"));
        let arr: Vec<Value> = serde_json::from_str(&text).unwrap();
        assert_eq!(arr[0]["name"], "Café 1");
        assert_eq!(arr[1]["emails"][0], "hi2@example.com");

        let mut buf = Vec::new();
        assert_eq!(write_ndjson(&src, &mut buf).unwrap(), 2);
        let lines: Vec<&str> = std::str::from_utf8(&buf).unwrap().lines().collect();
        assert_eq!(lines.len(), 2);
        let p: Place = serde_json::from_str(lines[1]).unwrap();
        assert_eq!(p.title, "Café 2");

        // Empty job: valid empty JSON array.
        let empty = store_with(&[]);
        let mut buf = Vec::new();
        write_json(&LeadSource::new(&empty, "j1").unwrap(), &mut buf).unwrap();
        assert_eq!(serde_json::from_slice::<Vec<Value>>(&buf).unwrap().len(), 0);
    }

    #[test]
    fn batches_page_through_everything() {
        let s = store_with(&(0..7).map(place).collect::<Vec<_>>());
        let src = LeadSource::new(&s, "j1").unwrap();
        let mut sizes = Vec::new();
        src.for_each_batch(3, |b| {
            sizes.push(b.len());
            Ok(())
        })
        .unwrap();
        assert_eq!(sizes, vec![3, 3, 1]);
    }

    #[test]
    fn hmac_signature_matches_rfc4231_vector() {
        // RFC 4231 test case 2.
        assert_eq!(
            sign_payload("Jefe", b"what do ya want for nothing?"),
            "sha256=5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn registry_lookup_and_validation() {
        let ids: Vec<&str> = list_plugins().iter().map(|p| p.meta.id).collect();
        assert_eq!(ids, vec!["wreq", "csv", "json", "ndjson", "webhook"]);
        assert!(get_exporter("hubspot").is_none());
        let wh = get_exporter("webhook").unwrap();
        assert_eq!(wh.target(), ExportTarget::Remote);
        let mut c = Config::new();
        assert!(wh.validate(&c).is_some());
        c.insert("url".into(), "https://hooks.example.com/x".into());
        assert_eq!(wh.validate(&c), None);
        c.insert("batchSize".into(), 5000.into());
        assert!(wh.validate(&c).is_some());
        assert_eq!(get_exporter("json").unwrap().file_extension(), Some("json"));
        let info = serde_json::to_value(&list_plugins()[4]).unwrap();
        assert_eq!(info["kind"], "exporter");
        assert_eq!(info["target"], "remote");
    }

    #[tokio::test]
    async fn file_exporters_need_a_path_and_leads() {
        let s = store_with(&[place(1)]);
        let src = LeadSource::new(&s, "j1").unwrap();
        let err = run_export("json", &src, &ExportContext::default())
            .await
            .unwrap_err();
        assert!(err.to_string().contains("destination file"));
        let dir = std::env::temp_dir().join(format!("mapreach-plugins-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("out.json");
        let r = run_export(
            "json",
            &src,
            &ExportContext {
                file_path: Some(path.clone()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(r.exported, 1);
        assert!(std::fs::read_to_string(&path).unwrap().contains("Café 1"));
        let empty = store_with(&[]);
        let err = run_export(
            "csv",
            &LeadSource::new(&empty, "j1").unwrap(),
            &ExportContext {
                file_path: Some(path),
                ..Default::default()
            },
        )
        .await
        .unwrap_err();
        assert!(err.to_string().contains("no leads"));
        std::fs::remove_dir_all(dir).ok();
    }

    /// Minimal HTTP/1.1 server: captures each request, answers 200.
    async fn capture_server(n: usize) -> (String, tokio::task::JoinHandle<Vec<(String, Vec<u8>)>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/hook", listener.local_addr().unwrap());
        let handle = tokio::spawn(async move {
            let mut out = Vec::new();
            for _ in 0..n {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = Vec::new();
                let mut chunk = [0u8; 8192];
                let (head, body) = loop {
                    let k = sock.read(&mut chunk).await.unwrap();
                    buf.extend_from_slice(&chunk[..k]);
                    if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..i]).to_string();
                        let len: usize = head
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|v| v.trim().parse().unwrap())
                            })
                            .unwrap_or(0);
                        while buf.len() < i + 4 + len {
                            let k = sock.read(&mut chunk).await.unwrap();
                            buf.extend_from_slice(&chunk[..k]);
                        }
                        break (head, buf[i + 4..i + 4 + len].to_vec());
                    }
                };
                sock.write_all(
                    b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}",
                )
                .await
                .unwrap();
                out.push((head, body));
            }
            out
        });
        (url, handle)
    }

    #[tokio::test]
    async fn webhook_posts_signed_batches() {
        let s = store_with(&(0..3).map(place).collect::<Vec<_>>());
        let src = LeadSource::new(&s, "j1").unwrap();
        let (url, server) = capture_server(2).await;
        let mut config = Config::new();
        config.insert("url".into(), url.into());
        config.insert("secret".into(), "s3cret".into());
        config.insert("batchSize".into(), 2.into());
        config.insert("authHeader".into(), "Bearer abc".into());
        let r = run_export(
            "webhook",
            &src,
            &ExportContext {
                config,
                file_path: None,
            },
        )
        .await
        .unwrap();
        assert_eq!(
            r,
            ExportResult {
                exported: 3,
                location: "127.0.0.1".into()
            }
        );

        let reqs = server.await.unwrap();
        assert_eq!(reqs.len(), 2);
        for (i, (head, body)) in reqs.iter().enumerate() {
            let lower = head.to_ascii_lowercase();
            assert!(lower.starts_with("post /hook"));
            assert!(lower.contains("authorization: bearer abc"));
            assert!(lower.contains(&format!(
                "x-leads-signature: {}",
                sign_payload("s3cret", body)
            )));
            let v: Value = serde_json::from_slice(body).unwrap();
            assert_eq!(v["source"], "google-maps-leads-scraper");
            assert_eq!(v["job"]["id"], "j1");
            assert_eq!(v["job"]["name"], "Cafés");
            assert_eq!(v["job"]["total"], 3);
            assert_eq!(v["batch"], i + 1);
            assert_eq!(
                v["leads"].as_array().unwrap().len(),
                if i == 0 { 2 } else { 1 }
            );
            assert!(v["leads"][0]["mapsUrl"].is_string());
        }
    }
}
