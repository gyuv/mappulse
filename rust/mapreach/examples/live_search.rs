//! One live search against Google (manual check): `cargo run --example live_search`
use mapreach::search::*;
use std::time::Duration;
use tokio_util::sync::CancellationToken;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let client = SearchClient::new("en", None)?;
    let t0 = std::time::Instant::now();
    client.warm_up().await?;
    println!("warm-up {} ms", t0.elapsed().as_millis());
    let o = SearchOptions { keyword: "dentist", lat: 25.0800, lon: 55.1400, zoom: 16, hl: "en", max_retries: 0, block_cooldown: Duration::from_secs(60) };
    let r = search_cell(&client, &o, &CancellationToken::new(), |_, _| {}).await;
    let a = &r.attempts[0];
    println!("outcome {:?} http {} bytes {} latency {} ms places {}", r.outcome, a.status, a.bytes, a.latency_ms, r.places.len());
    for p in r.places.iter().take(3) {
        println!("  {} | {} | {} | {} | {}★ ({})", p.title, p.phone, p.website, p.category, p.rating, p.review_count);
    }
    Ok(())
}
