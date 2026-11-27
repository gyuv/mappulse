//! Events streamed while a job runs (CLI prints them; the desktop shell
//! forwards them to the UI). Serialised with a `type` tag.

use serde::Serialize;

use crate::store::{Summary, TileRow};

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Plan { job_id: String, keyword: String, grid_zoom: u32, cell_size_km: f64, replan: bool, tiles: Vec<TileRow> },
    Tile { job_id: String, tile: TileRow, saturated: bool },
    Lead { job_id: String, title: String, lat: f64, lon: f64, has_email: bool, email: String },
    Counts { job_id: String, summary: Summary },
    Wait { job_id: String, reason: String, wait_ms: u64 },
    Status { job_id: String, status: String, reason: Option<String> },
    Log { job_id: String, level: &'static str, text: String },
}

pub type Emit = std::sync::Arc<dyn Fn(Event) + Send + Sync>;
