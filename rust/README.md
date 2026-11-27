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

Not yet ported: the browser fallback for JavaScript-only websites, place
pages (owner/reviews) and the Tauri desktop shell.
