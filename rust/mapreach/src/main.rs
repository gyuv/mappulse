//! `mapreach` CLI — scan, resume, list and export jobs without a browser.
//!
//!   mapreach scan --keyword dentist --lat 25.08 --lon 55.14 --radius 1000
//!   mapreach resume <job-id>
//!   mapreach jobs
//!   mapreach export <job-id> leads.csv
//!   mapreach export <job-id> leads.json --format json
//!   mapreach export <job-id> --format webhook --url https://hooks.example.com/x --secret s3cret
//!   mapreach plugins
//!
//! Ctrl-C pauses the job (progress is saved); `resume` continues it.

use std::path::PathBuf;
use std::sync::Arc;

use clap::{Parser, Subcommand};
use mapreach::engine::{run_job, RunOptions};
use mapreach::plugins::{list_plugins, run_export, Config, ExportContext, LeadSource};
use mapreach::events::Event;
use mapreach::store::{JobParams, JobRow, Store};
use tokio_util::sync::CancellationToken;

#[derive(Parser)]
#[command(name = "mapreach", version, about = "Google Maps lead scanner (no browser, resumable)")]
struct Cli {
    /// SQLite checkpoint file
    #[arg(long, global = true, default_value_os_t = default_db())]
    db: PathBuf,
    /// Print every event as JSON lines (for scripts / the desktop shell)
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Start a new scan
    Scan {
        #[arg(long, required = true)]
        keyword: Vec<String>,
        #[arg(long, allow_hyphen_values = true)]
        lat: f64,
        #[arg(long, allow_hyphen_values = true)]
        lon: f64,
        /// Radius in metres
        #[arg(long, default_value_t = 2000.0)]
        radius: f64,
        #[arg(long, default_value_t = 15)]
        zoom: u32,
        #[arg(long, default_value = "en")]
        lang: String,
        /// Skip website enrichment (emails, socials)
        #[arg(long)]
        no_enrich: bool,
        /// Proxy URL (repeatable): http://user:pass@host:port, socks5://host:port
        #[arg(long)]
        proxy: Vec<String>,
        /// Stop (and pause) after this many minutes
        #[arg(long, default_value_t = 30)]
        max_minutes: u64,
        #[arg(long, default_value = "")]
        name: String,
    },
    /// Continue a paused / interrupted job from its checkpoint
    Resume { job_id: String },
    /// List jobs with progress
    Jobs,
    /// Export a job's leads with an exporter plugin (csv, json, ndjson, webhook)
    Export {
        job_id: String,
        /// Destination file (file exporters)
        out: Option<PathBuf>,
        /// Exporter id — see `mapreach plugins`
        #[arg(long, default_value = "csv")]
        format: String,
        /// Webhook URL
        #[arg(long)]
        url: Option<String>,
        /// Webhook signing secret (adds X-Leads-Signature)
        #[arg(long)]
        secret: Option<String>,
        /// Leads per webhook request (1–1000)
        #[arg(long)]
        batch_size: Option<u32>,
        /// Authorization header value for the webhook
        #[arg(long)]
        auth_header: Option<String>,
    },
    /// List plugins (HTTP client, exporters) and their availability
    Plugins,
}

fn default_db() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default().join(".mapreach").join("mapreach.db")
}

fn print_event(e: &Event, json: bool) {
    if json {
        println!("{}", serde_json::to_string(e).unwrap_or_default());
        return;
    }
    match e {
        Event::Plan { keyword, tiles, grid_zoom, replan, .. } => {
            let done = tiles.iter().filter(|t| t.status == "ok" || t.status == "empty").count();
            println!("{} \"{keyword}\": {} tiles at z{grid_zoom}{}", if *replan { "re-plan" } else { "plan" }, tiles.len(), if done > 0 { format!(", {done} already done") } else { String::new() });
        }
        Event::Tile { tile, saturated, .. } if tile.status != "scanning" => println!(
            "  tile {:>3} {:<6} {:<12} {:>3} results, {:>3} new{}{}",
            tile.tile,
            tile.phase,
            tile.status,
            tile.results,
            tile.new_results,
            if *saturated { " · dense → split" } else { "" },
            tile.detail.as_deref().map(|d| format!(" · {d}")).unwrap_or_default()
        ),
        Event::Lead { title, email, .. } => println!("    lead {title}{}", if email.is_empty() { String::new() } else { format!(" ✉ {email}") }),
        Event::Wait { reason, wait_ms, .. } => println!("  ⏳ {reason}: waiting {}s", wait_ms / 1000),
        Event::Status { status, reason, .. } => println!("status: {status}{}", reason.as_deref().map(|r| format!(" ({r})")).unwrap_or_default()),
        Event::Log { level, text, .. } => println!("[{level}] {text}"),
        Event::Counts { summary: s, .. } => println!("  ── {} leads ({} enriched, {} with email) · tiles {}/{}", s.places, s.places_done, s.with_email, s.tiles_done, s.tiles_total),
        _ => {}
    }
}

async fn run(store: Arc<Store>, job_id: String, json: bool) -> anyhow::Result<()> {
    let cancel = CancellationToken::new();
    let (c2, id2) = (cancel.clone(), job_id.clone());
    tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            eprintln!("\nPausing… progress is saved; continue with `mapreach resume {id2}`");
            c2.cancel();
        }
    });
    let emit: mapreach::events::Emit = Arc::new(move |e| print_event(&e, json));
    let out = run_job(store.clone(), &job_id, emit, cancel, RunOptions::default()).await;
    let s = store.summary(&job_id)?;
    eprintln!(
        "\n{} — {} leads, {} with email, {} with phone · job {job_id}",
        out.status, s.places, s.with_email, s.with_phone
    );
    if out.status == "paused" {
        eprintln!("Resume with: mapreach resume {job_id}");
    }
    Ok(())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt().with_env_filter(tracing_subscriber::EnvFilter::from_default_env()).with_writer(std::io::stderr).init();
    let cli = Cli::parse();
    if let Some(dir) = cli.db.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let store = Arc::new(Store::open(&cli.db)?);
    let interrupted = store.mark_interrupted()?;
    if interrupted > 0 {
        eprintln!("{interrupted} job(s) were interrupted last time — `mapreach jobs` to see them.");
    }
    match cli.cmd {
        Cmd::Scan { keyword, lat, lon, radius, zoom, lang, no_enrich, proxy, max_minutes, name } => {
            let id = format!("{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis());
            let name = if name.is_empty() { keyword.join(", ") } else { name };
            let params = JobParams { keywords: keyword, lat, lon, radius_m: radius, zoom, lang, enrich: !no_enrich, proxies: proxy, max_minutes };
            store.create_job(&JobRow { id: id.clone(), name, date: id.clone(), status: "pending".into(), params })?;
            eprintln!("job {id}");
            run(store, id, cli.json).await?;
        }
        Cmd::Resume { job_id } => {
            let job = store.job(&job_id)?.ok_or_else(|| anyhow::anyhow!("no job {job_id}"))?;
            if job.status == "completed" {
                anyhow::bail!("job {job_id} is already completed");
            }
            run(store, job_id, cli.json).await?;
        }
        Cmd::Jobs => {
            for j in store.jobs()? {
                let s = store.summary(&j.id)?;
                println!(
                    "{}  {:<11} {:<28} {:>5} leads {:>5} ✉  tiles {}/{}",
                    j.id, j.status, j.name.chars().take(28).collect::<String>(), s.places, s.with_email, s.tiles_done, s.tiles_total
                );
            }
        }
        Cmd::Export { job_id, out, format, url, secret, batch_size, auth_header } => {
            let mut config = Config::new();
            for (k, v) in [("url", url), ("secret", secret), ("authHeader", auth_header)] {
                if let Some(v) = v {
                    config.insert(k.into(), v.into());
                }
            }
            if let Some(n) = batch_size {
                config.insert("batchSize".into(), n.into());
            }
            let source = LeadSource::new(&store, &job_id)?;
            let r = run_export(&format, &source, &ExportContext { config, file_path: out }).await?;
            if cli.json {
                println!("{}", serde_json::to_string(&r)?);
            } else {
                eprintln!("exported {} leads to {}", r.exported, r.location);
            }
        }
        Cmd::Plugins => {
            let plugins = list_plugins();
            if cli.json {
                println!("{}", serde_json::to_string_pretty(&plugins)?);
            } else {
                for p in plugins {
                    let kind = serde_json::to_value(p.meta.kind)?.as_str().unwrap_or_default().to_string();
                    println!(
                        "{:<8} {:<14} {:<10} {}{}",
                        p.meta.id,
                        kind,
                        if p.status.available { "available" } else { "missing" },
                        p.meta.name,
                        p.target.map(|t| format!(" ({})", serde_json::to_value(t).unwrap_or_default().as_str().unwrap_or_default())).unwrap_or_default()
                    );
                }
            }
        }
    }
    Ok(())
}
