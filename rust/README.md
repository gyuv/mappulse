# MapReach core (Rust)

Phase 3 of `docs/RUST_REWRITE_PLAN.md`: the scanning engine as a browserless
Rust library + CLI. Same rules as the Electron app's engine (tile planner,
density re-plan, in-tile saturation, checkpoint/resume, block handling), with
Google searched over plain HTTP using a real Chrome TLS/HTTP2 fingerprint
(`wreq`, Chrome 149 emulation).

```bash
cd rust/mapreach
cargo test                                   # unit + fake-Google tests
cargo run --release -- scan --keyword dentist --lat 25.08 --lon 55.14 --radius 1000
cargo run --release -- jobs
cargo run --release -- resume <job-id>      # Ctrl-C pauses; this continues
cargo run --release -- export <job-id> leads.csv
cargo run --release -- export <job-id> leads.json --format json
cargo run --release -- export <job-id> --format webhook --url https://hooks.example.com/x --secret s3cret
cargo run --release -- plugins             # plugins and availability (--json for machine output)
cargo run --example live_search             # one live search (sanity check)
```

| Module | What |
|---|---|
| `geo` | tile planning, circle clip, density re-plan, splits, in-tile counts |
| `place` | Google place-array parser (full details from the search response) |
| `search` | URL builder, outcome classifier, Chrome-fingerprinted client, retry policy |
| `store` | SQLite checkpoint (same tables as the app) |
| `enrich` | HTTP website enrichment: emails (mailto/text/JSON-LD/Cloudflare/obfuscated), phones, socials, MX check |
| `scan` | grid scanner (breadth → retry → refine), resumable |
| `engine` | job runner: streaming enrichment workers, final-state rules, CSV export |
| `events` | JSON-serialisable progress events (for a desktop shell) |
| `plugins` | plugin contracts + registry; exporters (csv, json, ndjson, webhook) |

Not yet ported: the browser fallback for JavaScript-only websites, place
pages (owner/reviews) and the Tauri desktop shell.

## Plugins

`src/plugins.rs` mirrors the Electron app's plugin layer
(`app/src/main/plugins/`), so both engines share one design:

- **`PluginMeta`** (id, kind, name, description, licence, platforms,
  licence warning) and **`PluginStatus`**, serialised camelCase like the
  TypeScript `PluginInfo`.
- **`Exporter`** trait: `target()` (`File` | `Remote`), `validate(&Config)`,
  `export(source, ctx) -> ExportResult`. `LeadSource` reads leads from the
  checkpoint store page by page; `run_export` validates and runs any exporter
  by id.
- **`Lead`**: the compact lead with the same field names and order as
  `lead.ts`. Remote exporters and JSON send this, never the full `Place`.
- **Exporters:** `csv` (the engine's CSV columns, BOM), `json` (array of
  leads), `ndjson` (full `Place` per line), `webhook` (JSON batches
  `{source, job:{id,name,total}, batch, leads}` with
  `X-Leads-Signature: sha256=<HMAC-SHA256(secret, raw body)>`, optional
  `Authorization`, retries on 429/5xx honouring `Retry-After`).
- **HTTP client:** the existing `search::Transport` remains the seam; the
  wreq Chrome-emulation client is listed as the `wreq` plugin.

Differences from the app: there is no Google Sheets or HubSpot exporter and no
browser-engine plugin yet. The CSV and NDJSON columns are the Rust `Place`
fields, not the app's 42-column `Entry`. Whole-number ratings serialise as
`4.0`, not `4`. Receivers should verify the signature over the raw body they
received and not re-serialise it.
