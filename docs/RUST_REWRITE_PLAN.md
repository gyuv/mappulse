# MapReach — Improvement & Rust Rewrite Plan

_v2 · 2026-11-27 · based on code review of `fce09c9`, live probe results, and web research
on proxies, Google bot detection and stealth tooling._

---

## 0. Goals and guiding principles

**Goals:** fast, efficient, hard to block, and fully transparent. You see every tile, every
failure reason, and can resume from the last checkpoint.

Principles (each one comes from evidence below):

1. **Stay off pages Google renders.** BotGuard (Google's anti-bot VM) runs on rendered
   Google pages, *including Maps*, and reportedly flags even headed, Playwright-driven
   Chrome. The JSON search endpoint passed 12/12 in our probe. Every step we move from
   "open a page" to "call JSON" is both faster **and** stealthier.
2. **Consistency beats rotation.** UA, client hints, TLS/H2 fingerprint, cookies and IP must
   all tell the same story. Rotating one piece while the others stay fixed is itself a signal.
3. **Pace per IP, not per job.** Blocks are mostly about rate per IP. Bench the IP that got a
   429 or CAPTCHA and keep going on the others. Never retry into a block.
4. **Observability first.** Every request has an outcome, is logged, and is visible in the UI.
   You can't tune what you can't see.
5. **Checkpoint everything.** Every tile and place state change is a DB row, so pause,
   crash or block never loses work.
6. **Have a legal fallback.** The `pb` format is undocumented, scraping violates Google's ToS,
   and Google is litigating against SerpApi over bypassing its bot protection. Keep the
   parsers isolated and keep the official Places API as an alternative data source.

---

## 1. What we know (evidence)

### 1.1 Probe results (home IP, Dubai, "restaurant", 12 tiles, ~2 s apart)
- `api` (Playwright request) vs `page` (fetch inside Chromium): **both 6/6 ok, 0 blocks**,
  ~1.0–1.3 s per search, both on `www.google.com/search?tbm=map`.
- `!7i100` **does** return 100 results per request.
- **Every** z16 tile in central Dubai saturated, so base zoom must adapt to density.
- ~0.5–0.7 MB decoded JSON per search, **~36–70 KB gzip-estimated** (≈ proxy-billed bytes).
  1,000 tiles ≈ 50 MB ≈ $0.05–0.40 of residential proxy traffic. Search is cheap; browser
  page loads (place details) are the expensive part.
- Place details via the browser: **~4.5 s per place** (Patchright + system Chrome).
- The fingerprint theory is **not confirmed** at this rate. The block threshold is still unknown.

### 1.1b Fingerprint check (`npm run probe -- --fingerprint`)
| Browser | sec-ch-ua brands | plugins | window.chrome | Verdict |
|---|---|---|---|---|
| Bundled headless shell (what v2.4 shipped) | **"HeadlessChrome" 151** | 0 | no | announces automation |
| System Chrome 158 (Playwright or Patchright) | "Google Chrome" 158 | 5 | yes | clean |

### 1.2 How Google detects automation (research)
- **BotGuard** checks `navigator.webdriver`, `window.chrome` props, automation leftovers,
  the CDP `Runtime.enable` leak, headless rendering artefacts, UA ↔ client-hint ↔ TLS
  consistency, IP reputation, and rate.
- The **old headless shell** (`chrome-headless-shell`) is the most fingerprintable mode. The
  new headless mode is the real browser without a window.
- **Patchright** (a patched Playwright) fixes the `Runtime.enable` leak and injected globals,
  and is maintained roughly monthly. `rebrowser-playwright` lags. `puppeteer-extra-stealth` is
  unmaintained. Camoufox (Firefox) and nodriver (Python) don't fit our stack.
- Rust options: **chaser-oxide** (chromiumoxide fork with transport-level CDP patches),
  **spider_fingerprint** (consistent fingerprint scripts), **stygian-browser** (AGPL: a
  licence problem for a paid closed-source app). All are self-reported and untested by us.

### 1.3 Proxies & IPs (research)
- Soft blocks (429, `/sorry/` CAPTCHA, empty results) hit the whole public IP. There's no
  published threshold or duration; retrying extends them. No effect on Google accounts.
- Datacenter IPs (VPS, cloud, most VPNs) are flagged fast. Residential works best
  (~$1–8/GB). VPN providers' SOCKS5 endpoints are a cheap middle ground.
- Proxies bill per GB, so browserless requests cut proxy cost as well as time.

---

## 2. Issues in the current app (status)

✅ fixed on branch `feat/block-diagnostics` · ⏳ planned · ❌ refuted

| # | Issue | Status |
|---|-------|--------|
| 1 | Empty tiles retried 3× as "network errors" (~10 s wasted each) | ✅ |
| 2 | Block error swallowed, so the job showed "completed, 0 leads" | ✅ fails with reason |
| 3 | Early-abort ran on bbox corner tiles (false "blocked") | ✅ centre-out order; counts block outcomes only |
| 4 | "Google caps at 20, so saturation is never detected" | ❌ probe: 100 returned |
| 5 | ~21% of tiles outside the circle | ✅ circle clipping |
| 6 | Grid fully sequential; details/enrichment start only after the whole grid | ⏳ Phase 2 (streaming pipeline) |
| 7 | Fixed batches of 3 cause head-of-line blocking | ⏳ Phase 2 (worker pool) |
| 8 | Website enrichment browser-first with fixed 3 s / 1.5 s sleeps | ⏳ Phase 2 (HTTP-first) |
| 9 | **No resume.** Restart marks jobs failed; tile state never persisted | ⏳ Phase 2 (SQLite checkpoint) |
| 10 | Failed tiles indistinguishable from empty, never retried | ✅ outcomes + end-of-scan retry |
| 11 | Cancel ignored during cooldowns | ✅ abortable sleeps |
| 12 | No Stop button; partial results unreachable | ✅ Stop in live panel; results for any finished job |
| 13 | Results viewer breaks on multi-line CSV fields | ⏳ Phase 2 (read from SQLite) |
| 14 | Preset silently overrides the user's zoom; preview ≠ reality | ✅ one shared planner |
| 15 | SOCKS5 proxies rejected; `user:pass@` auth broken | ✅ |
| 16 | Preview grid = up to 2000 SVG rectangles (laggy) | ✅ canvas |
| 17 | Lead count inflated by duplicates | ✅ counts unique |
| 18 | **UA pool contradicts the engine** (Chrome 127–131 + Safari/Edge/Opera UAs on a newer Chromium) | ✅ honest UA |
| 19 | **Launches `chromium_headless_shell`**, the most detectable mode, plus `--no-sandbox` | ✅ system Chrome first |
| 20 | Plain Playwright (CDP `Runtime.enable` leak, injected globals) | ✅ Patchright |
| 21 | Fresh browser context per keyword (cold, cookieless identity each time) | ✅ IdentityPool |
| 22 | Place details open every place page in a browser (BotGuard exposure, slowest step) | ⏳ Phase 2 |
| 23 | Every dense-city base tile saturates at z16 | ✅ density-adaptive zoom |

---

## 3. Phased roadmap

### Phase 0 — Diagnostics & live view ✅ (branch `feat/block-diagnostics`, uncommitted)
- `cell-search.ts`: response classifier (ok / empty / consent / rate_limited / captcha /
  html / parse_error / http_error / network) and a retry policy per outcome.
- Per-tile JSONL log `~/.gmaps-scraper/data/<jobId>.tiles.jsonl`.
- `scrape:tile` events; live map layer (canvas) + live panel (KPIs, ETA, cooldown, log, Stop).
- Transport switch (`api` | `page`) + `npm run probe` A/B CLI.
- **Remaining:** run the app end to end (`npm ci && npm run dev`) and commit.

### Phase 1 — Stealth hygiene (TypeScript) ✅ except the block-threshold probe
Quick, low-risk fixes to problems we created ourselves.
1. **One honest identity per session (#18):** delete the UA pool. Use the browser's own UA
   with `Headless` removed, and set `locale`/`Accept-Language` and timezone to match the
   target area. Never mix Safari/Edge UAs with Chromium.
2. **Real browser mode (#19):** launch full Chromium in new headless mode, or the user's
   installed Chrome (`channel: "chrome"`) when present. Bundle full Chromium instead of the
   headless shell. Drop `--no-sandbox` (keep it only on Linux when required).
3. **Patchright (#20):** swap the `playwright` import for `patchright`. Re-run the probe and
   the place-details path to compare.
4. **Persistent identity (#21):** one persistent profile directory per exit IP, warmed once
   (Maps homepage + consent) and reused across keywords and jobs. No fresh context per keyword.
5. **Proxy fixes (#15):** parse `scheme://user:pass@host:port` into Playwright's
   `{server, username, password}`. Health-check SOCKS5 too, against a real Maps search.
6. **Preview = reality (#14, #16):** apply the preset in the renderer exactly as the server
   does; canvas preview layer.
7. **Density-adaptive base zoom (#23):** if the first N centre tiles all saturate, raise the
   base zoom by 1 (up to 18) and re-plan the remaining tiles, instead of subdividing nearly
   every tile.
8. **Measure the block threshold:** a longer probe (e.g. 60 tiles at 0.5–1 s) per
   configuration. Needs your go-ahead, because it may soft-block your IP for a while.
9. **Measure wire bytes** per search (gzip), to price proxy GB per 1,000 tiles.

**Exit criteria:** probe shows no CAPTCHA at the "Safe" rate for 200+ tiles; place pages
load without consent or CAPTCHA interruptions; the proxy list accepts socks5 and auth.

### Phase 2 — Browserless pipeline + checkpoints ⏳
This is the core of "fast and efficient". **Recommendation:** prototype the risky part (the
place-details JSON endpoint) with the probe CLI in TS, then build Phase 2 **directly in Rust**
so we don't write the pipeline twice.

1. **Place details without a browser (#22):** reverse-engineer
   `/maps/preview/place?pb=…` (or the `/search` place response) from a real Maps session.
   No maintained open-source template exists. Fall back to the browser only on parse
   failure. Expected: about 5–10× faster details and most BotGuard exposure gone.
2. **Streaming pipeline (#6, #7):**
   `tiles → search workers → dedupe → details workers → enrich workers → writer`,
   with bounded queues. Leads appear seconds after the first tile.
3. **HTTP-first enrichment (#8):** fetch `/`, `/contact`, `/about` over plain HTTP. Decode
   Cloudflare-obfuscated emails (`data-cfemail`), check MX records. Use the browser only for
   near-empty JS sites. Website traffic goes **direct**, never through proxies.
4. **SQLite checkpoint & resume (#9, #13):** `jobs`, `tiles`, `places`, `identities`,
   `events` tables (schema in §4.3). Pause/Resume across restarts, "Retry failed tiles",
   CSV/XLSX/JSON export from the DB.

### Phase 3 — Rust core + Tauri shell ⏳
1. `core` crate: planner, identity layer, classifier, search, details, enrich, store.
   CLI first (`mapreach probe`, `mapreach scan`), tested headless.
2. Tauri v2 shell reusing the React UI. `lib/wails.ts` becomes `invoke` + `Channel<ScanEvent>`.
3. Browser fallback via **chaser-oxide** (or chromiumoxide) driving the system Chrome.
   Check licences: avoid AGPL unless you buy a commercial licence.
4. Updater (`tauri-plugin-updater`), signing, CI matrix. Target binary ~10–15 MB.

### Phase 4 — Data-source choice ⏳
A setting with three options: **Scraper** · **Google Places API** (official, no blocks, paid
per request, ~60 results/query, no emails) · **Hybrid** (API to discover places, our enrichment
for emails/socials). The same tile pipeline feeds all three. Show cost per 1,000 leads for
each option in the UI.

---

## 4. Rust architecture

### 4.1 Modules
```
Tauri v2 shell (React UI)
        │  tauri::ipc::Channel<ScanEvent>  (ordered, batched every ~100 ms)
        ▼
core crate
  ├─ planner     circle → tiles (centre-out, clipped), density-adaptive zoom, quadtree split
  ├─ identity    exit IP + cookie jar + one Chrome profile (wreq TLS/H2 + UA + sec-ch-ua)
  │              + governor quota + health score + circuit breaker
  ├─ scheduler   assigns tiles to identities; AIMD concurrency
  ├─ classifier  response → outcome (same taxonomy as Phase 0)
  ├─ search      /search?tbm=map&pb=…        (HTTP)
  ├─ details     /maps/preview/place?pb=…    (HTTP; browser fallback)
  ├─ enrich      reqwest + scraper; cfemail; MX via hickory-resolver (direct, no proxy)
  ├─ browser     chaser-oxide/chromiumoxide pool: fallbacks + manual CAPTCHA solve only
  ├─ store       rusqlite (WAL), single writer task via mpsc = the checkpoint
  └─ parsers     isolated; failing raw bodies saved for debugging
```

### 4.2 Identity layer (anti-block core)
```
new ─► warming (GET /maps, consent → cookies) ─► active
active ─ 429 ─► benched (Retry-After or 2^n min, cap 60) ─► warming
active ─ captcha ─► benched ≥ 60 min (direct mode: offer manual solve in a visible window)
active ─ consent ─► re-warm once (never counted as a block)
all identities benched ─► job auto-PAUSES with countdown (not "failed")
```
- Speed presets: **Safe** (direct/VPN: 1 in flight, 2–4 s jitter) · **Balanced** ·
  **Fast** (only with ≥ 10 identities). AIMD within the preset: speed up slowly after a run of
  clean responses, halve on any 429.
- A tile is `failed` only after k distinct identities have tried it; it's retried at the end.
- Supports `http`, `https`, `socks5`, `socks5h` with auth; geo-targeted where possible.
- Stats persist across runs (`identities` table) and show in the UI.

### 4.3 SQLite schema
```sql
jobs       (id, name, params_json, status, created_at, updated_at, error)
tiles      (job_id, tile_id, parent_id, depth, lat, lon, zoom, size_km,
            status /* queued|scanning|done|empty|saturated|failed|skipped */,
            outcome, results, new_results, attempts, identities_tried,
            http_status, bytes, latency_ms, identity_id, last_error,
            started_at, finished_at, PRIMARY KEY(job_id, tile_id))
places     (job_id, place_id, data_id, cid, json, stage /* found|detailed|enriched */,
            UNIQUE(job_id, place_id))
identities (id, kind, exit, profile, requests, ok, r429, captcha, bytes,
            benched_until, bench_level, last_used)
events     (job_id, ts, level, kind, tile_id, message)   -- capped
```
Resume: `scanning → queued`; requeue `queued` tiles and failed tiles under the attempt
limit; requeue places whose stage is below the target.

### 4.4 Event stream
```rust
enum ScanEvent {
  Plan { tiles: Vec<TileGeo> },
  Tile { id, status, outcome, results, new_results, attempts, http_status, detail,
         split_into: Option<[TileGeo; 4]> },
  Lead { place_id, name, lat, lon, has_email, has_phone },
  Stage { stage, done, queued, failed },
  Identity { id, state, benched_until, ok_rate },
  Paused { reason, resume_at },
  Log { level, msg },
  Checkpoint { tiles_done, leads },
}
```

### 4.5 Crates (versions checked on crates.io 2026-11-27)
`tauri 2.12` · `tokio` · `wreq 0.16` + `wreq-util` · `reqwest 0.13` · `governor 0.10` ·
`rusqlite 0.43` · `scraper 0.29` · `hickory-resolver 0.26` · `chaser-oxide 0.2` /
`chromiumoxide 0.9` · `spider_fingerprint` · `geo 0.33` · `csv` · `serde_json` · `tracing`.

---

## 5. UI target ("10/10")
- **The map is the job screen.** It shows tile states live; a saturated tile visibly splits;
  clicking a tile shows its details with Retry/Skip. (Hover tooltips and the canvas layer are
  done in Phase 0.)
- Panel: unique leads, tiles, rate, honest ETA, cooldown countdown, outcome counts, activity
  log, **Pause / Resume / Stop**. (Stop is done; Pause/Resume comes in Phase 2.)
- Pipeline bars: search → details → enrich → saved, with queue depths.
- Identity/proxy panel: per-IP success %, "benched until".
- Leads as pins plus a virtualised live table. Export CSV/XLSX/JSON with filters
  ("has email").
- Settings → **"Avoiding blocks"** guide:
  - Start small (1 keyword, 2–3 km).
  - On "Rate-limited", stop and wait ≥ 1 h.
  - Home internet is better than a VPN, which is better than a cloud server.
  - Use residential proxies for big or daily jobs.
  - Use the "Fast" preset only with 10+ proxies.
  - Pausing never loses work.

---

## 6. Expected impact (to be validated with the probe)

| Lever | Speed | Block risk | Proxy cost |
|-------|-------|-----------|-----------|
| Empty-tile fix + circle clip (done) | ++ | – | ++ |
| Honest UA + real headless + Patchright | 0 | ++ | 0 |
| Persistent warmed identities | + | ++ | + |
| Density-adaptive zoom | ++ (dense cities) | + | + |
| Browserless place details | +++ | +++ | +++ |
| Streaming pipeline + worker pools | +++ (time to first lead) | 0 | 0 |
| HTTP-first enrichment, direct (no proxy) | ++ | 0 | +++ |
| Per-identity benching + AIMD | + | +++ | + |
| Rust/Tauri (no Electron, no bundled Chromium) | + | 0 | 0 |

## 7. Open decisions (need your input)
1. **Commercial or personal use?** This decides AGPL libraries and how far to push stealth
   versus offering the official API.
2. **Phase 2 in TS first, or straight to Rust?** Recommendation: probe the details
   endpoint in TS, then build Phase 2 in Rust.
3. **OK to run a longer block-threshold probe** on your home IP?
4. **Proxy budget**, if any, and target countries. This sets the default presets.

## 8. Sources
Code review, probe log; research: gosom/google-maps-scraper, SerpApi pagination blog,
Tauri v2 docs, Resoneo BotGuard analysis (Oct 2026), Search Engine Land on SearchGuard,
Chrome headless docs, Patchright/rebrowser/Camoufox/nodriver benchmarks (2026),
chaser-oxide / spider_fingerprint / stygian-browser docs, proxy vendor pricing pages
(treat vendor numbers as marketing).
