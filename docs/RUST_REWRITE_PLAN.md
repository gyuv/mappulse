# MapReach — Improvement & Rust Rewrite Plan

_v2 · 2026-11-27 · based on code review of `fce09c9`, live probe results, and web research
on proxies, Google bot detection and stealth tooling._

_v2.1 · 2026-11-27 · two adversarial research passes (175 agents, 60 sourced claims, 53 surviving
a 3-vote refutation panel) tested every assumption below. Beliefs **1, 2, 4, 5, 6, 7** were
corrected; the biggest single error was a pinned dependency that does not exist. Corrections are
inline and tagged ⚠️; §1.4 is the summary._

---

## 0. Goals and guiding principles

**Goals:** fast, efficient, hard to block, and fully transparent. You see every tile, every
failure reason, and can resume from the last checkpoint.

Principles (each one comes from evidence below):

1. **Stay off pages Google renders.** ⚠️ *Revised:* no public source measures BotGuard on the
   `tbm=map` or `/maps/preview/place` JSON endpoints — the "it protects Maps" line is one
   consultancy's unreproduced reconstruction, and its numeric thresholds were refuted as
   pseudocode-derived marketing. The premise still holds on **observation**, not mechanism: the
   JSON path answered plain HTTP with a truthful non-browser UA and zero blocks at ~150 req/day,
   twice, from two exit networks. Treat that as absence-of-evidence at low volume, not immunity —
   ship the detection canary (§3 Phase 2). Every step from "open a page" to "call JSON" is still
   faster and cheaper; the stealth claim is a bet, instrumented as such.
2. **Consistency beats rotation.** UA, client hints, TLS/H2 fingerprint, cookies and IP must
   all tell the same story. Rotating one piece while the others stay fixed is itself a signal.
   ⚠️ Sharpened by measurement: a `HeadlessChrome/` UA **alone** downgrades us to Google's
   "limited view" (empty review_count, today-only hours), and a `ring`-based TLS handshake
   gets a flat 403 — so the invariant is testable, not decorative.
3. **Pace per IP, not per job.** ⚠️ Google's own help (86640) confirms blocks are **network**- and
   behaviour-scoped and names scrapers/rank-checkers explicitly, but publishes no threshold and no
   duration — and **no source supports "retrying extends them"**, so that half is folklore and is
   now marked unverified. What is documented: the remedy is stop-the-traffic or solve-the-CAPTCHA.
   Bench the IP that got a 429 or CAPTCHA and keep going on the others. Never retry into a block.
4. **Observability first.** Every request has an outcome, is logged, and is visible in the UI.
   You can't tune what you can't see.
5. **Checkpoint everything.** Every tile and place state change is a DB row, so pause,
   crash or block never loses work.
6. **Have a legal fallback.** The `pb` format is undocumented, scraping violates Google's ToS,
   and Google is litigating against SerpApi over bypassing its bot protection. Keep the
   parsers isolated and keep the official Places API as an alternative data source.
   ⚠️ Both halves adjusted: the litigation has since been **dismissed twice** (last 2026-11-09),
   while the *circumvention* findings adverse to our exact techniques survived — and the "official
   fallback" cannot legally store names/addresses either (§7.1, §3 Phase 4).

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
- ⚠️ Rust options as originally listed: **chaser-oxide**, **spider_fingerprint**, **stygian-browser**
  (AGPL). **chaser-oxide has since been deleted from this plan** — repo 404s, no release since
  0.2.4, stealth tests `#[ignore]`d (§1.4 #3, §4.5). spider_fingerprint and stygian-browser remain
  self-reported and untested by us.
- ⚠️ What the stealth benchmarks actually say: on the one Google cell in
  [browsers-benchmark](https://github.com/techinz/browsers-benchmark) (35 configs, run 2026-11-22/25),
  **31 fail** — including patchright, camoufox and both invisible-playwright variants. Patchright
  scores 74.7 headed but **5.1 headless (0% bypass)**; its headline number is earned entirely on
  non-Google vendors, with a different proxy IP per engine as a confound. Conclusion: **HTTP-first is
  the strategy; the browser is a fallback, and only ever a headed one.**

### 1.3 Proxies & IPs (research)
- ⚠️ Soft blocks (429, `/sorry/`, empty results, **and 200 bodies carrying a block page**) apply
  to the whole public IP/network. Still **no published threshold or duration anywhere** — that
  absence is now confirmed rather than assumed, from Google's own help article and five
  independent search angles. "Retrying extends them" has **zero** published support: downgraded
  to an unverified hypothesis to probe, not to model.
- ⚠️ "Datacenter is flagged fast, residential works best" is overstated. Measured (AIMultiple,
  updated 2026-11-17): residential **and** datacenter both land **55–75%** real-page rates on
  bot-filtering sites, with single-provider scores swinging 20 points day to day. Model cost as
  `GB × (1/success_rate)` including billed blocked/retry bytes, and seed identity health at ~60%,
  not 95%. A US cloud exit served `tbm=map` JSON unblocked at low pace.
- ⚠️ The ~$1–8/GB figure is dead: its source's headline spread was an arithmetic artifact of
  ignoring published pay-as-you-go routes. Defensible restatement for a 5 GB/month buyer as of
  2026-11-27 is **~$1–16 per effective GB**, with credit expiry and metered retries as the real
  drivers. Vendor-advertised 95–99% is marketing.
- **Never route Google traffic through Cloudflare Workers** (AS13335 egress → 429/403/`/sorry`).
- Proxies bill per GB, so browserless requests cut proxy cost as well as time.

### 1.4 v2.1 research deltas (what actually changed our plan)

The short version: **two of our three hardest work items are already solved by other people, and
one of our pinned dependencies does not exist.**

| # | v2 belief | Verified 2026-11 finding |
|---|---|---|
| 1 | BotGuard gates Maps pages, so JSON is stealthier | Unproven on JSON; observed unblocked. Instrument, don't assert |
| 2 | No maintained `/maps/preview/place` pb template exists | **False.** ≥5 live templates, 4 independently re-verified in Nov 2026, one already in Rust |
| 3 | Patchright is our stealth fallback; chaser-oxide is our Rust browser | Patchright **fails the only Google cell** in browsers-benchmark and scores 5.1/0% headless; **chaser-oxide's repo 404s** |
| 4 | Retrying extends blocks | No source. Folklore |
| 5 | Residential ≫ datacenter, $1–8/GB | 55–75% either tier; $1–16/GB effective |
| 6 | wreq beats reqwest on fingerprint | Unmeasured. The only production Rust crawler ships plain reqwest. **But `ring` → 403; aws-lc-rs is a hard requirement** |
| 7 | Google v. SerpApi = real legal risk | Dismissed twice (Jul 20, Nov 9 2026), **but** the court accepted our exact techniques as §1201 circumvention, and Reddit v. SerpApi went the other way |
| 8 | Website enrichment is safe and cheap | **Zero sources found on this leg anywhere.** Asserted, not researched |

The two load-bearing new facts:

- **Details is a port, not a reverse-engineering project** — keyed on the `0x..:0x..` feature id
  (`entry.ts` `dataId`), no cookies required, ~25–150 KB per stateless GET.
- **A stale key or drifted template returns HTTP 200 with a ~1.5 KB empty stub**, not an error.
  Our classifier must read the body, never the status code. That single fact reshapes §4.1.

---

## 2. Issues in the current app (status)

✅ fixed on branch `feat/block-diagnostics` · ✅‍📦 committed on that branch · ⏳ planned · ❌ refuted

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
| 20 | Plain Playwright (CDP `Runtime.enable` leak, injected globals) | ✅ Patchright — ⚠️ **but Patchright fails the only Google cell in browsers-benchmark (74.7 headed / 5.1 headless, 0% bypass). Headed only, never headless** |
| 21 | Fresh browser context per keyword (cold, cookieless identity each time) | ✅ IdentityPool |
| 22 | Place details open every place page in a browser (BotGuard exposure, slowest step) | ⏳ Phase 2 — ⚠️ **rewritten: fid-keyed HTTP templates are public and live cookie-less. The genuinely broken lane is *reviews* (`listugcposts` 400/403 stateless), not details** |
| 23 | Every dense-city base tile saturates at z16 | ✅ density-adaptive zoom |

---

## 3. Phased roadmap

### Phase 0 — Diagnostics & live view ✅ (branch `feat/block-diagnostics`, 11 commits ahead of main)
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
This is the core of "fast and efficient". ⚠️ **Recommendation revised:** the details endpoint is no
longer the risky unknown (§1.4), so the prototype shrinks to a **half-day probe gate (P0–P2, P5, P8
below)** — replay published templates, prove keying, settle the cookie tier — then build Phase 2
**directly in Rust**. Writing the pipeline twice in TS would now be pure waste.

1. **Place details without a browser (#22):** ⚠️ **this is a port, not a reverse-engineering
   project.** Public fid-keyed templates exist and were re-verified live in Nov 2026:
   [SurfSense `fetch.py` `_PLACE_DETAIL_PB`](https://github.com/MODSetter/SurfSense/blob/main/backend/plugins/proprietary/google_maps/fetch.py)
   (Apache-2.0, 17k★, pushed 2026-11-26) ·
   [GoogleMapsCollector `build_place_pb`](https://github.com/promisingcoder/GoogleMapsCollector/blob/main/gmaps_extractor/urls.py)
   · [scrape.do `DETAIL_PB`](https://scrape.do/blog/google-maps-scraping/) (2026-03 template still
   live 2026-11) · [gscrape `pb.py`](https://github.com/chukfinley/gscrape/blob/main/src/gscrape/maps/pb.py)
   · [local-finder `place.rs`](https://raw.githubusercontent.com/Sadat-Rakib/local-finder/main/src/enrich/place.rs)
   (already Rust). Seed from these **and still capture one ourselves** — the real RE delta is the
   block→field minimisation map, which no source publishes (`!13m57`/`!15m108`/`!72m22` semantics
   are unknown; the 92.7% token overlap between the two independent templates marks the
   load-bearing blocks).
   - **Keying:** the `0x..:0x..` feature id only — `entry.dataId` (`entry.ts:210-222`). A ChIJ
     place_id or decimal CID in the `!1s` slot returns **HTTP 200 with a ~1,543-byte empty stub**,
     not an error. ChIJ → fid decodes offline (base64url, two LE fixed64s), so never design a
     place_id- or CID-keyed path.
   - **Cookies:** zero required (optional `SOCS` for EU interstitials; NID self-mint stays a
     field-loss contingency only — SurfSense measured no benefit and disabled its NID pool by
     default 2026-10-14). Send a real `Chrome/` UA; `HeadlessChrome/` alone yields the limited view.
   - **Fallback:** browser only on `Outcome != Found` — never on status code, because a 200 can
     carry an empty stub *or* an echo of our own IP's centre (§4.1 classifier).
   - **Expected:** 5–10× faster details (one stateless GET vs ~4.5 s + a Chromium process).
     ⚠️ BotGuard exposure does **not** mostly disappear — it migrates to **reviews**: our
     `reviews.ts:182` `listugcposts` path is the actually-dead lane (400/403 stateless as of
     Oct 2026; 403 even over residential). Migrate to `GetLocalBoqProxy` (anonymous, fid-keyed,
     ~10 reviews/page, `jd[1][10]`) or keep the browser for review text only.
   - **Skip the call when possible:** the `tbm=map` body already carries phone `[178][0][0]`,
     website `[7][0]`, address `[39]`, rating `[4][7]`, categories `[13]`, place_id `[78]`,
     dataId `[10]`. But review count `[4][8]` and full-week hours `[203][0]` drifted to
     null/today-only by 2026-11-26 — verify against one live tile run before relying on it.
   - **Gate before Rust:** P0 replay · P1 keying proof · P2 cookie-tier matrix · P5 stub/echo
     battery · P8 reviews-lane comparison. Budget ~0.5 s `min_interval`, ~5 places/s per residential
     IP, ~40/s over an 11-IP pool, 429s at 16+ concurrent on one exit.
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
   ⚠️ `Channel` is the documented primitive for ordered high-throughput streams (`emit` explicitly
   is not); never return a plain `Vec<u8>` (it arrives as a ~3.6× JSON number array) and route tile
   images via a custom URI-scheme protocol.
3. ⚠️ **Browser fallback: `chaser-oxide` is deleted from this plan — its GitHub repo 404s under both
   plausible owners, no release since 0.2.4 (2026-04-20), and its "undetectable" claims rest on
   `#[ignore]`d tests.** Replace with: (a) chromiumoxide driving system Chrome, or (b) the
   [official Tauri v2 Node.js sidecar](https://v2.tauri.app/learn/sidecar-nodejs/) (maintained
   2026-11-25) running our **existing Patchright engine** — which is where the working TS code already
   lives. Check licences: avoid AGPL unless you buy a commercial licence.
4. Updater (`tauri-plugin-updater`), signing, CI matrix. ⚠️ Target binary ~10–15 MB is
   **incompatible with a bundled Node sidecar** (~+15–60 MB). Pick one explicitly.

### Phase 4 — Data-source choice ⏳
A setting with three options: **Scraper** · **Google Places API** (official, no blocks, ~60
results/query, no emails) · **Hybrid** (API to discover places, our enrichment for emails/socials).
The same tile pipeline feeds all three. Show cost per 1,000 leads for each option in the UI.
- ⚠️ **The API is cheaper to trial than the plan assumed:** since 2025-03-01 the $200 credit was
  replaced by per-SKU monthly free caps (Essentials 10k / Pro 5k / Enterprise 1k; IDs-Only SKUs
  unlimited), and **place IDs may be stored indefinitely** (coordinates only 30 days).
- ⚠️ **But it does not buy the same deliverable:** Maps Platform ToS §3.2.3(a)(iii) bars copying
  business names/addresses into a stored lead DB *even when obtained via the API*. The official
  lane buys reliability and legal surface, not our export.
- ⚠️ `price_level` is **API-only**: null across 40 measured place arrays on `tbm=map` and absent on
  the anonymous fid-keyed `preview/place` path. Drop it from the scraper's desired-field list and
  show it only in the API/Hybrid columns of the cost table.

---

## 4. Rust architecture

### 4.1 Modules
```
Tauri v2 shell (React UI)
        │  tauri::ipc::Channel<ScanEvent>  (ordered, batched every ~100 ms)
        ▼
core crate
  ├─ planner     circle → tiles (centre-out, clipped), density-adaptive zoom, quadtree split
  │              ⚠️ !1d altitude = 2πR·cos(lat)·(H/2)/(256·tan(fov/2)·2^z), fov=13.1, and vary !4f
  │                 with zoom. SerpApi's formula matches Google's own emitted !1d; geotap's omits
  │                 the FOV term and is wrong by a constant 8.709× → tiles sampling ~3 zoom levels
  │                 of what was asked. Fixture-test one captured pb per zoom rung.
  ├─ identity    exit IP + cookie jar + one Chrome profile (TLS/H2 + UA + sec-ch-ua)
  │              + governor quota + health score + circuit breaker   (⚠️ wreq-vs-reqwest is an A/B, §4.5)
  ├─ scheduler   assigns tiles to identities; AIMD concurrency
  ├─ pb          ⚠️ typed AST builder that RECOMPUTES every !Nm descendant count — never
  │              format!() string concat: a wrong element count returns 400 *or an empty place*.
  │              Port gmaps-extractor's _nested_check + the 14-vs-17 ftid param as unit tests.
  │              Sanitize '!','#','*' in string slots (*21/*2A); fixed-point coords only (no 'e-0').
  ├─ classifier  ⚠️ body-derived outcome, never status-code-derived: Found | Stub | Echo | Consent |
  │              Blocked | Format | FieldLoss (port vibb-launcher preview.rs). Guards: body starts
  │              with )]}' ; json[6] length ~260 not 2 ; returned point vs fid S2 cell ≥20 shared
  │              leading bits and ≤200 m, else it is an Echo of our own IP centre.
  ├─ search      /search?tbm=map&pb=…        (HTTP) ⚠️ prefer harvesting Google's own emitted pb
  │              from the logged-out /maps/search <link> preload and splicing !8i<offset> —
  │              drift-tolerant, and most contact fields are already in that body.
  ├─ details     /maps/preview/place?pb={fid}-only template (HTTP; browser fallback ONLY on
  │              Outcome != Found). Fields: dig(body,(6,)) 11 name · 18 address · 183-1 parts ·
  │              7-0 website · 178-0-0 phone · 4-7 rating · 4-8 count · 13 categories ·
  │              203-0 hours (reject <7 days; service-area tail["204"] fallback) · 175-3 histogram ·
  │              78 place_id · 10 data_id · 154-0-0 description · 37 photos
  ├─ enrich      reqwest + scraper; cfemail; MX via hickory-resolver (direct, no proxy)
  │              ⚠️ belief 8 is UNRESEARCHED — adopt spatie-crawler's per-origin AdaptiveThrottle
  │                 (50 ms–5 s, doubling on 429/5xx) and respect_robots for this leg.
  ├─ browser     chromiumoxide / Tauri Node sidecar+Patchright: fallbacks + manual CAPTCHA solve
  │              only (⚠️ chaser-oxide removed — repo 404s, §1.4 #3)
  ├─ store       rusqlite (WAL), single writer task via mpsc = the checkpoint
  │              ⚠️ hard gate: bundled libsqlite3 ≥3.51.3 (WAL-reset corruption spans 3.7.0–3.51.2,
  │                 fixed 2026-03-13; the exposed pattern is exactly aggressive multi-thread
  │                 checkpointing). Plus reader-gap discipline or the -wal grows unbounded.
  │                 CI: cargo tree | grep libsqlite3-sys + SELECT sqlite_version().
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
- ⚠️ **Details ride the same warmed identity as their search** (the `IdentityPool` already does
  this) — optional `SOCS` for EU interstitials, **no NID mint by default** (reversal trigger is the
  FieldLoss canary), real `Chrome/` UA never `HeadlessChrome/`.
- ⚠️ **Measured budgets to seed the governor:** ~0.5 s `min_interval`, ~5 place lookups/s per
  residential IP, ~40/s across an 11-IP pool, 429s at 16+ concurrent on one exit.
- ⚠️ **On 403/429: rotate the exit, never retry the same IP, and do not fall back to Chromium** —
  a new exit clears it in seconds; a headless render costs 10–30 s and a process. Adopt geotap's
  pacing shape: +500 ms per consecutive block, hard abort at 50.
- ⚠️ **Count a 200-with-block-body and a silent stub as bench-worthy outcomes**, not just 429/CAPTCHA:
  blocks can arrive inside a successful response and can follow you to a fresh IP.
- ⚠️ Never route Google traffic through Cloudflare Workers (AS13335 → 429/403/`/sorry`).

### 4.3 SQLite schema
```sql
jobs       (id, name, params_json, status, created_at, updated_at, error)
tiles      (job_id, tile_id, parent_id, depth, lat, lon, zoom, size_km,
            status /* queued|scanning|done|empty|saturated|failed|skipped */,
            outcome, results, new_results, attempts, identities_tried,
            http_status, bytes, latency_ms, identity_id, last_error,
            started_at, finished_at, PRIMARY KEY(job_id, tile_id))
places     (job_id, place_id, data_id /* ⚠️ the fid: the ONLY valid details key */, cid, json,
            stage /* found|detailed|enriched */, outcome /* found|stub|echo|consent|blocked|
            format|field_loss */, bytes /* ⚠️ ~1.5 KB = stub, ~25-150 KB = real */,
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

### 4.5 Crates (re-checked 2026-11-27 after the adversarial pass)
**Pinned:** `tauri 2.12` · `tokio` · `reqwest` **with rustls `aws-lc-rs` as `default_provider`,
installed before any crate pulls in `ring`** (a ring handshake gets a flat **403** from Google;
our core pulls ring transitively — this is a build-order constraint, not a preference) + ALPN
`http/1.1` · `rusqlite 0.43` **bundling libsqlite3 ≥ 3.51.3** (hard CI gate) · `governor 0.10` ·
`scraper 0.29` · `hickory-resolver 0.26` · `geo 0.33` · `csv` · `serde_json` · `tracing`.

**⚠️ Removed:** `chaser-oxide 0.2` — **vaporware for planning purposes**: repo 404s under both
plausible owners, no release since 0.2.4 (2026-04-20), stealth claims rest on `#[ignore]`d tests.
Use `chromiumoxide 0.9`, or a Tauri Node sidecar running our existing Patchright engine.

**⚠️ Demoted to A/B, not a pin:** `wreq 0.16` + `wreq-util`. No public measurement of wreq vs reqwest
against Google Maps exists, and the one production Rust crawler ships plain reqwest. Keep it in the
probe matrix. Note the counter-argument: forcing ALPN `http/1.1` behind a Chrome UA is *itself* a
signal, since real Chrome offers h2 to Google — so "mimic harder" is not monotonically better.
`spider_fingerprint` stays unvalidated.

**Prior art to read, not to depend on** (all near-zero-star; audit first):
[local-finder](https://raw.githubusercontent.com/Sadat-Rakib/local-finder/main/src/enrich/place.rs)
(Rust: `google_tls()`, field digs, stub detection) ·
[spatie-crawler 0.2.2](https://docs.rs/spatie-crawler/latest/spatie_crawler/) (Rust, MIT, 2026-11-24 —
checkpoint/resume + AdaptiveThrottle semantics matching §4.1; 60 downloads, repo not browsable) ·
[seczoid/localleads](https://github.com/seczoid/localleads) · [usedel/placemill](https://github.com/usedel/placemill)
(Tauri v2 + grid scraping) · [gosom/google-maps-scraper](https://github.com/gosom/google-maps-scraper)
(8.4k★, `-fast-mode` browserless tier — **free oracle: run it on our queries and diff fields/blocks per exit IP**).

**Toolchain to port:** [serpapi/google-maps-pb-decoder](https://github.com/serpapi/google-maps-pb-decoder)
(Ruby, decode-only, **archived 2026-02-25**, ~8 commits of string parsing — cheap to port as a test
fixture) · [deproto](https://github.com/MrDebugger/deproto) (Python pb tree builder with **automatic
count management**; contains zero Maps knowledge, it is only the count machinery) ·
[techinz/browsers-benchmark](https://github.com/techinz/browsers-benchmark) (re-runnable 35-engine
stealth harness — run it with **one fixed IP** and our actual `tbm=map` endpoint) ·
[iceinvein/tauri-ipc-bench](https://github.com/iceinvein/tauri-ipc-bench) for our own `ScanEvent` payloads.
⚠️ `pbtk` **crashes** on these structures; it is not the tool for this.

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

## 6. Expected impact (⚠️ two rows re-scored after the research pass)

| Lever | Speed | Block risk | Proxy cost |
|-------|-------|-----------|-----------|
| Empty-tile fix + circle clip (done) | ++ | – | ++ |
| Honest UA + real headless + Patchright | 0 | **+ (was ++)** — Patchright fails the only Google cell tested; the win is dropping `HeadlessChrome/`, not the patch | 0 |
| Persistent warmed identities | + | ++ | + |
| Density-adaptive zoom | ++ (dense cities) | + | + |
| Browserless place details | +++ | **++ (was +++)** — removes the render, but reviews stay exposed until `GetLocalBoqProxy` lands | +++ |
| Streaming pipeline + worker pools | +++ (time to first lead) | 0 | 0 |
| HTTP-first enrichment, direct (no proxy) | ++ | **unknown** — belief 8, zero sources | +++ |
| Per-identity benching + AIMD | + | ++ | + |
| Rust/Tauri (no Electron, no bundled Chromium) | + | 0 | **0, or +15–60 MB if a Node sidecar is bundled** |

## 7. Open decisions
1. **Still yours: commercial or personal use?** ⚠️ Reframed by the research — this is now mostly a
   *legal-surface* question rather than an AGPL question. Google v. SerpApi was dismissed twice
   (2026-07-20 and **2026-11-09**, Dkt. 62; re-plead deadline moved to **2026-12-10**, Dkt. 64), but
   that is not a safe harbour: neither order concerns Maps, hiQ was ruled inapposite to DMCA, and
   the same court **accepted** masking automated queries "by misrepresenting the device, software,
   or location" plus syndicating one solved challenge as adequately-pled §1201 circumvention — which
   describes our fingerprint consistency and per-exit-IP identity reuse almost verbatim. [Reddit v.
   SerpApi](https://cacm.acm.org/opinion/web-scraping-as-illegal-circumvention/) (S.D.N.Y., 2026-07-31)
   went the **opposite** way on the same measure once the licence chain was pled, including claims
   against proxy vendors *and the data buyer*. Also correct the ToS anchors: the Maps terms the plan
   cited are a stale June-2025 locale snapshot (canonical revision **2026-01-27**), the clause that
   bites is **2(c) mass-download / bulk feeds**, not 2(d), and there is **no personal-use carve-out**
   — the automated-access/robots.txt prohibition lives in the main Google ToS. Note the one
   favourable data point: robots.txt (live-checked 2026-11-27) `Allow`s `/maps/search/`,
   `/maps/place/` and `/search?*tbm=map` for all agents — access policy, not a licence.
   **Re-check the docket after 2026-12-10 before finalising this section.**
2. **⚠️ Decided by evidence (was "needs your input"):** the endpoint is no longer unknown, so the TS
   prototype collapses to the half-day probe gate (P0–P2, P5, P8 in §3 Phase 2.1) — replay published
   templates against live `dataId`s, prove keying, settle the cookie tier. Then build Phase 2 once,
   in Rust, with the ported pb builder, the body-derived outcome classifier, and golden fixtures.
3. **Still yours: OK to run the block-threshold probe?** ⚠️ Now: run P4 (100 fetches → 0.25 s → 16-worker
   burst) on a **disposable exit**, not your home IP — warmed identities are the scarce asset and no
   published threshold exists to reason from.
4. **⚠️ Revised: proxy budget.** Price at **$1–16 per effective GB** (not $1–8) and seed every identity
   at **~60% success** (not 95%), billing retries and blocked bytes. Excludes Cloudflare Workers entirely.
5. **New, needs your input: does belief 8 get a research pass?** The website-enrichment leg
   (data-cfemail, MX checks, third-party-site blocking) came back with **zero sources** from two
   independent sweeps. It is the only unexamined part of the pipeline.

## 8. Sources
Code review, probe log. **v2 (superseded where flagged):** gosom/google-maps-scraper, SerpApi
pagination blog, Tauri v2 docs, Resoneo BotGuard analysis (Oct 2026 — ⚠️ single self-cited
reconstruction; its "version 41 rotates per script" was contradicted by its own update and its
numeric thresholds were refuted), Search Engine Land on SearchGuard, Chrome headless docs,
Patchright/rebrowser/Camoufox/nodriver claims, ~~chaser-oxide docs~~ (⚠️ 404, see §1.4 #3),
stygian-browser, proxy vendor pricing pages (⚠️ treat vendor numbers as marketing — they were).

**v2.1 additions (each claim survived a 3-vote adversarial panel; 7 of 60 were killed):**
[browser-harness Google Maps skill](https://github.com/browser-use/browser-harness/blob/main/agent-workspace/domain-skills/google-maps/scraping.md)
(field-tested 2026-10-23, re-verified live 2026-11-27) ·
[SurfSense `fetch.py`](https://github.com/MODSetter/SurfSense/blob/main/backend/plugins/proprietary/google_maps/fetch.py) ·
[GoogleMapsCollector `urls.py`](https://github.com/promisingcoder/GoogleMapsCollector/blob/main/gmaps_extractor/urls.py) +
[known-limitations](https://github.com/promisingcoder/GoogleMapsCollector/blob/main/docs/known-limitations.md) ·
[gscrape `pb.py`](https://github.com/chukfinley/gscrape/blob/main/src/gscrape/maps/pb.py) +
[REVERSE-ENGINEERING.md](https://github.com/chukfinley/gscrape/blob/main/docs/REVERSE-ENGINEERING.md) ·
[scrape.do guide](https://scrape.do/blog/google-maps-scraping/) ·
[Mahanaicoach/google-maps-scraper-kit](https://github.com/Mahanaicoach/google-maps-scraper-kit) ·
[vibb-launcher `preview.rs`](https://github.com/palchrb/vibb-launcher/blob/main/server/src/integrations/map_links/preview.rs) ·
[YasogaN PR #47](https://github.com/YasogaN/google-maps-review-scraper/pull/47) ·
[tabiji RPC/ToS reality-check](https://github.com/tyrantpiper/tabiji/blob/main/docs/research/map_geo/2026-10-21-google-maps-internal-rpc-cloudflare-proxy-tos-reality-check.md) ·
[rendis/geotap](https://github.com/rendis/geotap) (⚠️ 0★, dormant, altitude formula wrong by 8.709×) ·
[browsers-benchmark](https://github.com/techinz/browsers-benchmark) ·
[LuanRT/BgUtils](https://github.com/LuanRT/BgUtils) (⚠️ YouTube-scoped only; "does not bypass BotGuard") ·
[Abel's BotGuard teardown](https://tomabel.ee/disclosures/botguard-disassembled/) ·
[Google help 86640](https://support.google.com/websearch/answer/86640?hl=en) ·
[AIMultiple proxy benchmark](https://aimultiple.com/proxy-for-scraping) ·
[Google v. SerpApi 2026-11-09 order (PDF)](https://serpapi.com/blog/content/files/2026/11/62.0--2026-11-09--ORDER-GRANTING-MOTION-TO-DISMISS-WITH-LEAVE-TO-AMEND-by.pdf) ·
[FindLaw case summary](https://caselaw.findlaw.com/court/us-dis-crt-n-d-cal/350669.html) ·
[Google Maps terms](https://www.google.com/intl/en-GB_ALL/help/terms_maps/) ·
[Maps Platform terms](https://cloud.google.com/maps-platform/terms) ·
[Places usage & billing](https://developers.google.com/maps/documentation/places/web-service/usage-and-billing) ·
[Tauri sidecar](https://v2.tauri.app/learn/sidecar-nodejs/) ·
[Tauri IPC](https://v2.tauri.app/develop/calling-frontend/) ·
[IPC bandwidth wall](https://www.mechanicalrock.io/blog/it-s-physics-not-a-bug-the-ipc-bandwidth-wall-in-webview-apps) ·
[SQLite WAL](https://sqlite.org/wal.html) ·
[governor](https://crates.io/crates/governor) ·
[serpapi/google-maps-pb-decoder](https://github.com/serpapi/google-maps-pb-decoder).
