<div align="center">

# Google Maps Leads Scraper

**Free, open-source, 100% local Google Maps lead extraction — no AI, no APIs, no payments.**

🚀 **2★** — [Star the repo](https://github.com/userisaziz/google-maps-leads-scraper) if you find it helpful! <a href="https://star-history.com/#userisaziz/google-maps-leads-scraper" target="_blank">📊 Star History</a>

Turn any area into a structured lead list from your desktop. Deterministic tile-by-tile extraction. All data stays on your machine.

<!-- Sponsor -->
[![Become a Sponsor](https://img.shields.io/badge/Support%20me-on%20GitHub-181717)](https://github.com/sponsors/userisaziz)

</div>

## 📡 SEO • GEO • AMD Metadata

<div align="center">

<!-- Open Graph / Social Media -->
<meta property="og:title" content="Google Maps Leads Scraper - 100% Local Lead Extraction">
<meta property="og:description" content="Extract structured business leads from Google Maps tile-by-tile, completely on your desktop. No APIs, no AI services, no monthly payments. Free, open-source Electron app.">
<meta property="og:type" content="website">
<meta property="og:url" content="https://github.com/userisaziz/google-maps-leads-scraper">
<meta property="og:image" content="https://userisaziz.github.io/google-maps-leads-scraper/assets/screenshot.png">
<meta property="og:site_name" content="Google Maps Leads Scraper">
<meta property="og:locale" content="en_US">

<!-- Twitter -->
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Google Maps Leads Scraper - 100% Local Lead Extraction">
<meta name="twitter:description" content="Extract structured business leads from Google Maps tile-by-tile, completely on your desktop. No APIs, no AI services, no monthly payments.">
<meta name="twitter:image" content="https://userisaziz.github.io/google-maps-leads-scraper/assets/screenshot.png">

<!-- Geo / Location -->
<meta name="geo.region" content="Global">
<meta name="geo.placename" content="Google Maps">
<meta name="geo.position" content="0.000000,0.000000">

<!-- AMD Dependency Declaration -->
<!-- This project uses: Electron 33, React 18, Vite 6, Tailwind CSS 4, Patchright, better-sqlite3, Cheerio, Zod -->
<!-- Purpose: Deterministic tile-by-tile Google Maps lead extraction, 100% local, no AI, no APIs -->
<!-- For: Desktop application that extracts structured business leads from Google Maps -->
<!-- License: MIT -->
<!-- Author: Abdul Aziz -->
<!-- Repository: https://github.com/userisaziz/google-maps-leads-scraper -->
<!-- Download: https://github.com/userisaziz/google-maps-leads-scraper/releases -->
<!-- Website: https://userisaziz.github.io/google-maps-leads-scraper -->
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "Google Maps Leads Scraper",
  "url": "https://userisaziz.github.io/google-maps-leads-scraper/",
  "description": "Extract structured business leads from Google Maps tile-by-tile, completely on your desktop. No APIs, no AI services, no monthly payments. Free, open-source Electron app.",
  "applicationCategory": "BusinessApplication",
  "operatingSystem": "Windows, macOS, Linux",
  "downloadUrl": "https://github.com/userisaziz/google-maps-leads-scraper/releases/latest",
  "codeRepository": "https://github.com/userisaziz/google-maps-leads-scraper",
  "license": "https://opensource.org/licenses/MIT",
  "isAccessibleForFree": true,
  "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
  "author": { "@type": "Person", "name": "Abdul Aziz" },
  "image": "https://raw.githubusercontent.com/userisaziz/google-maps-leads-scraper/main/assets/screenshot.png"
}
</script>

</div>

## 👀 What's New

| Version | Release | Highlights |
|---------|---------|------------|
| **v2.4.0** | Latest | macOS Intel + Apple Silicon builds, tile-by-tile extraction, SQLite checkpoint & resume |
| **v2.3.0** | MapReach → Google Maps Leads Scraper | Brand rename, new license, improved extraction |
| **v2.2.0** | Resilience Engine | 429 handling, consent auto-accept, browser crash recovery |
| **v2.1.0** | Plugin System | MCP agents, Camoufox browser, webhook exporters |

<a href="https://github.com/userisaziz/google-maps-leads-scraper/releases" target="_blank">📦 View All Releases</a>

---

## 🌟 Quick Stats

<div align="center">

| Metric | Value |
|--------|-------|
| ⭐ **Stars** | [![Stars](https://img.shields.io/github/stars/userisaziz/google-maps-leads-scraper?style=social)](https://github.com/userisaziz/google-maps-leads-scraper/stargazers) |
| 🍴 **Forks** | [![Forks](https://img.shields.io/github/forks/userisaziz/google-maps-leads-scraper?style=social)](https://github.com/userisaziz/google-maps-leads-scraper/network) |
| 📦 **Releases** | [![Releases](https://img.shields.io/github/releases/userisaziz/google-maps-leads-scraper)](https://github.com/userisaziz/google-maps-leads-scraper/releases) |
| 🐛 **Issues** | [![Issues](https://img.shields.io/github/issues/userisaziz/google-maps-leads-scraper)](https://github.com/userisaziz/google-maps-leads-scraper/issues) |
| 🛠️ **Tech** | Electron 33 • React 18 • Tailwind 4 • Patchright • SQLite |

</div>

---

## ✨ Features

### Scraping engine

| Feature | Description |
|---------|-------------|
| **Live tile map** | Every grid tile shows its status, result count, HTTP code and retries in real time |
| **Checkpoint & resume** | Tiles and leads saved in SQLite as they happen. Pause / Resume, crash recovery |
| **Adaptive grid** | Circle-clipped, centre-out tiles; dense areas re-plan one zoom finer |
| **Full details without page visits** | Name, phone, website, address, hours, rating from search response |
| **Streaming pipeline** | Leads enriched by parallel workers while scanning continues |
| **HTTP-first website enrichment** | Emails from mailto, text, JSON-LD, Cloudflare-protected addresses |
| **Optional full place pages** | Owner, review snippets, rating breakdown (slower) |
| **Exports** | Paged results view with filters; CSV export with Excel-friendly UTF-8 |

### Resilience & anti-detection

| Feature | Description |
|---------|-------------|
| **Real browser fingerprint** | Uses your installed Google Chrome through Patchright |
| **Persistent sessions** | One warmed browser identity per exit IP, reused across keywords |
| **Clear failure reasons** | Every search classified (ok, empty, consent, 429, CAPTCHA, block, parse, network) |
| **Smart blocking response** | 429s honour Retry-After; repeated blocks pause job 20-60 min |
| **Proxies** | http/https/socks5 with auth; website checks go direct |
| **Browser crash recovery** | Relaunches browser and continues |
| **Chrome-TLS HTTP (`impit`)** | Optional search transport with Chrome's own TLS/HTTP/2 fingerprint |

### Desktop app

| Feature | Description |
|---------|-------------|
| **Cross-platform** | Windows (x64), macOS (Intel + Apple Silicon), Linux (AppImage) |
| **Interactive map** | Pick centre by clicking, drag marker, see coverage in Leaflet |
| **Dark / light theme** | System-aware toggle |
| **Auto-update** | Built-in updater checks GitHub Releases |

---

## 📂 Where Your Data Lives

Everything stays on your machine in `~/.gmaps-scraper/`:

| File | Holds |
|------|-------|
| `jobs.db` | One row per job: name, config, status, failure reason |
| `scan.db` | `tiles` (per-tile status, zoom, size, results) and `places` (unique leads) |
| `reviews.db` | Review history for jobs with Monitor reviews on |
| `telemetry.db` | Run statistics used by the Dashboard |
| `identities/` | Warmed browser profile per exit IP |

**Open the folder from the app:** Settings → Open data folder.

---

## ⏱️ How a scan runs

1. **Plan.** Your radius and strategy become a grid. Tiles outside the circle are dropped; walked centre-outwards.
2. **Search a tile.** One Maps request per tile, HTTP-first. Response carries name, category, phone, website, address, lat/lng, rating, place ID.
3. **Dedupe.** A place already seen in an overlapping tile is not counted again.
4. **Refine when saturated.** If a tile returns full results, splits into four finer tiles.
5. **Enrich in parallel.** Worker pool visits each business's website for email, socials, contact pages; checks MX records.
6. **Checkpoint continuously.** Tile status and lead rows written as they happen.
7. **Finish, or pause honestly.** Completion, cancellation, rate-limit pause, or interrupted job.

---

## 🛠️ Strategies

| Strategy | Zoom | Scroll depth | Mode | Trade-off |
|----------|------|--------------|------|-----------|
| **Quick** | 14 | 3 | fast mode (reduced payload) | fastest, basic fields |
| **Standard** | 15 | 10 | full | balanced coverage and speed |
| **Detailed** | 16 | 20 | full | denser grid, deeper scroll |
| **Deep** | 17 | 40 | full | maximum coverage, slowest |

---

## 📂 Project structure

```
├ app/                        Electron desktop application
│   ├── src/
│   │   ├── main/
│   │   │   ├── scraper/        engine, grid, cell search, pipeline, enrichment,
│   │   │   │                   browser, identity, proxies, resilience, csv, reviews
│   │   │   ├── store/          SQLite persistence (jobs, scan checkpoint, reviews)
│   │   │   ├── probe.ts        Block/fingerprint probe CLI
│   │   │   ├── ipc.ts          IPC handlers (renderer ↔ main)
│   │   │   └── updater.ts      Auto-update logic
│   │   ├── preload/            Context bridge
│   │   └── renderer/           React UI (views, components, hooks)
│   ├── electron-builder.yml    Packaging, targets, artifact names, publish config
│   └── scripts/                Build helpers (browser bundling)
├ website/                    Download landing page (GitHub Pages)
├ rust/mapreach/              The same engine as a browserless Rust crate + CLI
├ assets/                     README and website images, plus the scan recording
├ docs/                       Reviews, measurements and the Rust/Tauri plan
└ .github/workflows/          CI (checks on every PR), releases, website deploy
```

---

## 🚀 Getting started

### Prerequisites

- **Node.js** 20+
- **npm**

### Development

```bash
cd app
npm ci
npm run dev
```

This compiles the main/preload processes, starts the Vite dev server, and launches Electron with hot reload. Scraping uses your installed Google Chrome if present (recommended); otherwise install the built-in browser from Settings.

### Build

```bash
npm run build:mac     # macOS (Intel + Apple Silicon)
npm run build:win     # Windows x64
npm run build:linux   # Linux AppImage
npm run build:all     # everything
```

Artifacts land in `app/release/` and are named `GoogleMapsLeadsScraper-…` (see [Releases](#releases)).

### Test

```bash
npm test              # all tests (fetches a Node build of SQLite on first run)
npm run typecheck     # renderer, main and preload
npm run lint          # ESLint (type-aware)
npm run format:check  # Prettier
```

CI runs all of these on every pull request.

### Block probe

```bash
npm run probe -- --keyword "dentist" --lat 25.08 --lon 55.14 --tiles 20
npm run probe -- --keyword x --lat 25.08 --lon 55.14 --fingerprint   # what Google can see about the browser
npm run probe -- --keyword "cafe" --lat 25.08 --lon 55.14 --transport all   # api vs page vs impit
npm run probe -- --detectors --out detector-report                        # bot-detector pages, no Google traffic
```

Scans a few tiles with no retries and prints each search's outcome, HTTP status, size and latency, stopping early if Google starts blocking. Use it to check whether a connection or proxy is being rate-limited before running a big job.

---

## 📖 Documentation

- **[Website](https://userisaziz.github.io/google-maps-leads-scraper/)** — Download landing page, published from `website/` to GitHub Pages
- **[Releases](https://github.com/userisaziz/google-maps-leads-scraper/releases)** — Binaries for all platforms
- **[GitHub Wiki](https://github.com/userisaziz/google-maps-leads-scraper/wiki)** — Additional docs and tutorials (coming soon)

---

## 🤝 Contributing

Want to improve this project? See [CONTRIBUTING.md](CONTRIBUTING.md) for:

- How to report bugs
- How to suggest features
- Development setup instructions
- Code style guidelines
- Pull request process

<details>
<summary>💡 Quick ways to contribute</summary>

- **Submit a bug report** — Use the issue template
- **Suggest a feature** — Open an issue with "Feature:" prefix
- **Improve documentation** — Add missing tables, clarify steps
- **Submit a pull request** — Follow the contributing guide
- **Spread the word** — Share on social media, Reddit, relevant communities

</details>

---

## 📄 License

[MIT](LICENSE) © 2026 Abdul Aziz. Use it, change it, ship it.

Scraping Google Maps may breach Google's terms of service. You are responsible for how you use the data and for complying with the laws that apply to you, including privacy and anti-spam rules when you contact the businesses you find.

<a href="#inventory" title="Back to top">↑</a>

<div align="center">

<!-- Open Graph / Social Media -->
<meta property="og:title" content="Google Maps Leads Scraper - 100% Local Lead Extraction">
<meta property="og:description" content="Extract structured business leads from Google Maps tile-by-tile, completely on your desktop. No APIs, no AI services, no monthly payments. Free, open-source Electron app.">
<meta property="og:type" content="website">
<meta property="og:url" content="https://github.com/userisaziz/google-maps-leads-scraper">
<meta property="og:image" content="https://userisaziz.github.io/google-maps-leads-scraper/assets/screenshot.png">
<meta property="og:site_name" content="Google Maps Leads Scraper">

<!-- Twitter -->
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Google Maps Leads Scraper - 100% Local Lead Extraction">
<meta name="twitter:description" content="Extract structured business leads from Google Maps tile-by-tile, completely on your desktop. No APIs, no AI services, no monthly payments.">
<meta name="twitter:image" content="https://userisaziz.github.io/google-maps-leads-scraper/assets/screenshot.png">

<!-- Geo / Location -->
<meta name="geo.region" content="Global">
<meta name="geo.placename" content="Google Maps">
<meta name="geo.position" content="0.000000,0.000000">

<!-- AMD Dependency Declaration -->
<!-- This project uses: Electron, React, Vite, Tailwind CSS, Patchright, better-sqlite3, Cheerio, Zod -->
<!-- For: Desktop lead extraction from Google Maps, tile-by-tile, structured CSV export -->

</div>

---

## 🎥 Watch it work

**Launch video (31 s, with sound):** [assets/launch-video.mp4](https://github.com/userisaziz/google-maps-leads-scraper/blob/main/assets/launch-video.mp4) — a real scan, start to finish, with the run's own numbers. Built with [HyperFrames](https://github.com/heygen-com/hyperframes); the project and sound credits are in [`launch/video`](launch/video).

[![Launch video: one Google Maps search stops at 100 places, so the app searches tile by tile](assets/launch-video-poster.jpg)](https://github.com/userisaziz/google-maps-leads-scraper/blob/main/assets/launch-video.mp4)

This is the app scanning 2.5 km of Dubai, one tile at a time. The tile being searched is the one lit up in the grid; every pin that appears is a business that came out of that tile.

![Tile-by-tile scan: tiles light up, leads stream in](assets/scan-tiles.gif)

**Full recording, uncut (108 s, 1280p):** [assets/scan-tiles.mp4](https://github.com/userisaziz/google-maps-leads-scraper/raw/main/assets/scan-tiles.mp4)

The same run, finished — the live board on the right counts leads, emails, tile coverage and enrichment while the activity log narrates each tile:

![Completed scan: 224 leads from 36 base tiles](assets/screenshot.png)

<details>
<summary>What that run actually produced (real numbers, straight out of the app's own database)</summary>

| | |
|---|---|
| **Query** | one keyword, `cafes in Dubai`, 2.5 km radius, **Quick** strategy |
| **Tile searches** | 36 base tiles (0.78 km each) + 16 refinement tiles (0.39 km each) = **52** |
| **Raw place results returned** | **5,200** |
| **Unique leads kept after dedupe** | **224** (96 % of raw results were duplicates across overlapping tiles) |
| **With phone** | **210** |
| **With email (found on the business's own site)** | **88** |
| **Wall clock** | **106 seconds** |

A second, real job shows the other extreme: `valve company`, 812 tiles, 5,076 raw results, **13** unique leads — a narrow B2B niche where the map genuinely holds few businesses. The engine reports the same honest coverage either way; it does not pad a thin area with junk.

</details>

## 📸 The screens

Every image here is a capture of the running app on real data — no mockups.

| | |
|---|---|
| ![New scan: keywords, strategy, centre and the cost plate reading 569 tile searches and 1,138–5,690 leads](assets/screen-scrape.jpg) | **Configure.** Keywords, strategy, centre, radius — and the plate bottom-left is the planner's own arithmetic *before you start*: 569 tile searches for this circle, and the lead range that implies. |
| ![Jobs: eleven completed scans with lead counts, email counts and tile coverage](assets/screen-jobs.jpg) | **The record.** Every job with its leads, emails and how many tiles it walked. Paused or interrupted jobs resume from the last tile, not from the beginning. |
| ![Dashboard: eleven jobs, all completed, with the five most recent below](assets/screen-dashboard.jpg) | **Overview.** Totals first, then the recent list. Light follows the platform, dark is one toggle away. |
| ![Settings: theme, browser detection, block-avoidance guidance and the data folder button](assets/screen-settings.jpg) | **Settings.** Which browser it will drive, how to stay inside Google's rate limits, and a button that opens the SQLite folder on disk. |

> The four screens above are the shipped look: the Apple HIG colourway — hairline borders, rounded controls, system type, state tags as colour washes. The recording and the finished-scan still at the top were captured before that change, in the previous Wayfind colourway; the layout, panels, numbers and behaviour are identical, the borders are heavier.

---

## 🏗️ Architecture

Three layers, one process boundary, one file format in between (SQLite).

```
┌──────────────────────────── Electron main process ────────────────────────────┐
│  ipc.ts ── the only surface the UI may call (scrape:start / pause / resume /   │
│            results / tiles / summary / export, app:info, proxy health, …)      │
│    │                                                                           │
│    ├─ scraper/engine.ts ─── owns one job's lifecycle: plan → scan → enrich →   │
│    │                        checkpoint → finish, plus pause/resume/cancel      │
│    │   ├─ grid.ts / grid-scan.ts ── circle-clipped tile grid, centre-out       │
│    │   │                          ordering, re-plan one zoom finer, split a   │
│    │   │                          saturated tile into four                     │
│    │   ├─ cell-search.ts / search-job.ts ── one tile → one Maps search,        │
│    │   │                          HTTP-first, browser only when needed        │
│    │   ├─ pipeline.ts / bounded-set.ts ── bounded worker queue: enrichment     │
│    │   │                          runs while scanning continues               │
│    │   ├─ http-enrich.ts / site-extract.ts / website-scraper.ts ── mailto,    │
│    │   │                          text, JSON-LD, Cloudflare-obfuscated emails,│
│    │   │                          contact/team pages, MX check on the domain  │
│    │   ├─ resilience.ts ── classifies every search (ok, empty, consent, 429,  │
│    │   │                  captcha, block, parse, network) and decides retry,  │
│    │   │                  cool-down or job pause                              │
│    │   ├─ browser.ts / identity.ts ── Patchright driving your real Chrome;    │
│    │   │                  one warmed identity (cookies, consent) per exit IP   │
│    │   └─ proxy.ts ── http/https/socks5 with auth, health-checked per proxy     │
│    │                                                                           │
│    └─ store/ ── better-sqlite3 (synchronous, WAL): jobs.db · scan.db ·        │
│                 reviews.db · telemetry.db                                      │
└───────────────── preload/index.ts: contextBridge, onEvent(channel) ───────────┘

┌──────────────────────────── Renderer (React 18) ──────────────────────────────┐
│  views/  dashboard · map (Leaflet) · jobs · settings                           │
│  components/  scrape-config-panel · live-scan (the board) · grid-overlay ·     │
│               results-dialog · ui/* (Radix primitives)                         │
│  hooks/  TanStack Query for reads, useLiveScan for the pushed event stream     │
└───────────────────────────────────────────────────────────────────────────────┘
```

### Why it is shaped like this

- **The main process does all the work; the renderer is a viewer.** Nothing about scraping, the filesystem or the network is reachable from the page (`contextIsolation: true`, `nodeIntegration: false`). The UI can only call the channels in `ipc.ts` and subscribe to events.
- **SQLite is the job's memory, not the app's.** Every tile result and every lead is written the moment it arrives. Closing the app mid-scan, a power cut, or a crash leaves the job `interrupted`, and Resume continues from the last checkpointed tile — that is why there is no in-memory queue that a restart could lose.
- **Scanning and enrichment are decoupled.** The scanner's job is tile searches; enrichment (visiting each business's website for an email) happens in a bounded worker pool fed by the same pipeline. That is why the first leads show up within seconds rather than after the last tile.
- **Failure is a typed outcome, not an exception.** `resilience.ts` records *why* a tile failed, and the UI paints that reason (the colour of the tile, and the reason line under a paused job). A 429 honours `Retry-After`; repeated blocks pause the job and auto-resume after 20–60 minutes instead of hammering Google.

## 📂 Where your data lives

Everything stays on your machine in `~/.gmaps-scraper/`:

| File | Holds |
|------|-------|
| `jobs.db` | one row per job: name, config (keywords, centre, radius, strategy, proxies), status, failure reason |
| `scan.db` | `tiles` (per-tile status, zoom, size, results, new results, attempts, HTTP code) and `places` (one row per unique lead) |
| `reviews.db` | review history for jobs with *Monitor reviews* on |
| `telemetry.db` | run statistics used by the Dashboard |
| `identities/` | the warmed browser profile per exit IP |

**Open the folder from the app:** Settings → Open data folder.

---

## ⏱️ How a scan runs

1. **Plan.** Your radius and strategy become a grid. Tiles outside the circle are dropped; the grid is walked centre-outwards, so the most valuable area is covered first if you stop early.
2. **Search a tile.** One Maps request per tile, HTTP-first. The response already carries name, category, phone, website, address, lat/lng, rating, review count, hours, place ID and more — no per-business page load.
3. **Dedupe.** A place already seen in an overlapping tile is not counted again. In the filmed run above, 5,200 raw results became 224 unique leads.
4. **Refine when a tile is saturated.** If a tile returns a full page and the results are genuinely packed inside it, the engine splits it into four finer tiles (or re-plans the area one zoom finer) so nothing hides behind the result cap. That is where the "refine" tiles in the log come from.
5. **Enrich in parallel.** A worker pool visits each business's own website — `mailto:` links, visible text, JSON-LD, Cloudflare-obfuscated addresses, then `/contact` and `/team` — and checks the email domain has MX records. A real browser is launched only for sites that need JavaScript.
6. **Checkpoint continuously.** Tile status and lead rows are written as they happen; the map, the counters and the activity log are driven by those same events.
7. **Finish, or pause honestly.** Completion, cancellation, a rate-limit pause with a countdown, or an `interrupted` job after the app closed — each is a distinct state in the Jobs table with a reason you can read.

## 📊 Strategies

The strategy is the coverage/speed dial. Zoom sets tile size; depth is how far each search is scrolled.

| Strategy | Zoom | Scroll depth | Mode | Trade-off |
|----------|------|--------------|------|-----------|
| **Quick** | 14 | 3 | fast mode (reduced payload) | fastest, basic fields |
| **Standard** | 15 | 10 | full | balanced coverage and speed |
| **Detailed** | 16 | 20 | full | denser grid, deeper scroll |
| **Deep** | 17 | 40 | full | maximum coverage, slowest |

---

## 🎁 What you get per lead

Each scraped business includes 30+ data points:

| Data | Details |
|------|---------|
| **Business Info** | Name, category, description, status, price range |
| **Contact** | Phone, website, emails (from the website), additional phones |
| **Location** | Full address, lat/lng, plus code, timezone, street view URL |
| **Social & Web** | Social media profiles, website description, key people |
| **Ratings** | Overall rating, review count; per-rating breakdown and sub-ratings with *Full place pages* |
| **Reviews** | Review snippets with *Full place pages*; full review history with *Monitor reviews* |
| **Hours** | Opening hours per day, popular times heatmap |
| **Media** | Photos, thumbnails, menu links, reservation & ordering links |
| **Metadata** | Google Maps link, place ID, CID, credit cards accepted; owner info with *Full place pages* |

---

## ✨ Features

### Scraping engine

| Feature | Description |
|---------|-------------|
| **Live tile map** | Every grid tile shows its status, result count, HTTP code and retries in real time; the board shows leads, emails found, ETA and an activity log |
| **Checkpoint & resume** | Tiles and leads are saved in SQLite as they happen. Pause / Resume, crash and restart recovery (`interrupted` jobs), resume after a time limit |
| **Adaptive grid** | Circle-clipped, centre-out tiles; dense areas re-plan one zoom finer, and tiles whose results are genuinely packed inside them split into four |
| **Full details without page visits** | Name, phone, website, address, hours, rating, categories, place ID and more come straight out of the search response |
| **Streaming pipeline** | Leads are enriched by parallel workers while scanning continues, so the first leads arrive in seconds |
| **HTTP-first website enrichment** | Emails from mailto, text, JSON-LD and Cloudflare-protected addresses; phones, socials, contact and team pages; email domains checked for MX records; browser fallback only for JavaScript-only sites |
| **Optional full place pages** | Owner, review snippets and rating breakdown (slower), plus review monitoring across runs |
| **Exports** | Paged results view with filters; CSV export with Excel-friendly UTF-8 |

### Resilience & anti-detection

| Feature | Description |
|---------|-------------|
| **Real browser fingerprint** | Uses your installed Google Chrome when available, through Patchright (a patched Playwright without the usual automation leaks), with a user agent that matches the browser exactly |
| **Persistent sessions** | One warmed browser identity (cookies, consent) per exit IP, reused across keywords and jobs |
| **Clear failure reasons** | Every search is classified (ok, empty, consent, 429, CAPTCHA, block page, parse error, network) and logged per tile |
| **Smart blocking response** | Consent walls are accepted automatically; 429s honour `Retry-After`; repeated blocks pause the job and auto-resume after 20–60 min instead of hammering Google |
| **Proxies** | http / https / socks5 with username and password; each proxy health-checked with a reason (auth, blocked, unreachable). Website checks go direct, saving proxy bandwidth |
| **Browser crash recovery** | Relaunches the browser and continues |
| **Chrome-TLS HTTP (`impit`)** | Optional search transport and website client that sends Chrome's own TLS, HTTP/2 and header fingerprint, with no browser process |
| **Bot-detector check** | Settings → Plugins (or `npm run probe -- --detectors`) runs public fingerprint test pages against the shipped browser; a weekly CI job catches regressions |

### Plugins and integrations

Every swappable piece is a plugin with its licence and platforms declared, and Settings → Plugins only offers what can run on your machine. Full design and measurements: [`docs/PLUGINS_PLAN.md`](docs/PLUGINS_PLAN.md).

| Kind | Plugins |
|------|---------|
| **HTTP client** | Node fetch (default) · **impit** (Chrome TLS impersonation, bundled) |
| **Browser engine** | **Chrome via Patchright** (default) · Camoufox (Firefox, one-click download inside the app with a progress bar) |
| **Exporter** | CSV · JSON · NDJSON · Webhook (HMAC-signed) · HubSpot · Google Sheets. Any of them can run automatically when a job completes |
| **AI agents (MCP)** | The app serves MCP on `127.0.0.1` with a token: agents can find and filter leads, export them, and start, pause or stop scans. Claude Desktop can use a read-and-export stdio server |

Connect Claude Code to the running app (Settings → Plugins → AI agents copies this with your token):

```bash
claude mcp add --transport http google-maps-leads http://127.0.0.1:7823/mcp \
  --header "Authorization: Bearer <token>"
```

### Desktop app

| Feature | Description |
|---------|-------------|
| **Cross-platform** | Windows (x64), macOS (Intel + Apple Silicon), Linux (AppImage) |
| **Interactive map** | Pick the centre by clicking, drag the marker, see coverage and the tile grid in Leaflet |
| **Dark / light theme** | System-aware toggle, applied to the map's own marks as well |
| **Auto-update** | Built-in updater checks GitHub Releases |

---

## 🛠️ Tech stack

| Layer | Technology |
|-------|------------|
| **Desktop shell** | Electron 33 |
| **Frontend** | React 18, Vite 6, Tailwind CSS 4, Radix UI, TanStack Query |
| **Scraping** | Patchright (patched Playwright) driving Google Chrome; plain HTTP for search and websites |
| **Data parsing** | Cheerio, Zod validation |
| **Storage** | better-sqlite3: jobs, checkpoint (tiles + leads), reviews, telemetry |
| **Map UI** | Leaflet + react-leaflet |
| **Testing** | Vitest |

---

## 🚀 Getting started

### Prerequisites

- **Node.js** 20+
- **npm**

### Development

```bash
cd app
npm ci
npm run dev
```

This compiles the main/preload processes, starts the Vite dev server, and launches Electron with hot reload. Scraping uses your installed Google Chrome if present (recommended); otherwise install the built-in browser from Settings.

### Build

```bash
npm run build:mac     # macOS (Intel + Apple Silicon)
npm run build:win     # Windows x64
npm run build:linux   # Linux AppImage
npm run build:all     # everything
```

Artifacts land in `app/release/` and are named `GoogleMapsLeadsScraper-…` (see [Releases](#releases)).

### Test

```bash
npm test              # all tests (fetches a Node build of SQLite on first run)
npm run typecheck     # renderer, main and preload
npm run lint          # ESLint (type-aware)
npm run format:check  # Prettier
```

CI runs all of these on every pull request.

### Block probe

```bash
npm run probe -- --keyword "dentist" --lat 25.08 --lon 55.14 --tiles 20
npm run probe -- --keyword x --lat 25.08 --lon 55.14 --fingerprint   # what Google can see about the browser
npm run probe -- --keyword "cafe" --lat 25.08 --lon 55.14 --transport all   # api vs page vs impit
npm run probe -- --detectors --out detector-report                        # bot-detector pages, no Google traffic
```

Scans a few tiles with no retries and prints each search's outcome, HTTP status, size and latency, stopping early if Google starts blocking. Use it to check whether a connection or proxy is being rate-limited before running a big job.

---

## 📁 Project structure

```
├ app/                        Electron desktop application
│   ├── src/
│   │   ├── main/
│   │   │   ├── scraper/        engine, grid, cell search, pipeline, enrichment,
│   │   │   │                   browser, identity, proxies, resilience, csv, reviews
│   │   │   ├── store/          SQLite persistence (jobs, scan checkpoint, reviews)
│   │   │   ├── probe.ts        Block/fingerprint probe CLI
│   │   │   ├── ipc.ts          IPC handlers (renderer ↔ main)
│   │   │   └── updater.ts      Auto-update logic
│   │   ├── preload/            Context bridge
│   │   └── renderer/           React UI (views, components, hooks)
│   ├── electron-builder.yml    Packaging, targets, artifact names, publish config
│   └── scripts/                Build helpers (browser bundling)
├ website/                    Download landing page (GitHub Pages)
├ rust/mapreach/              The same engine as a browserless Rust crate + CLI
│                               (Phase 3 of the rewrite plan: Google over plain
│                               HTTP with a Chrome TLS fingerprint, no Electron)
├ assets/                     README and website images, plus the scan recording
├ docs/                       Reviews, measurements and the Rust/Tauri plan
└ .github/workflows/          CI (checks on every PR), releases, website deploy
```

---

## 🌐 Website

**[userisaziz.github.io/google-maps-leads-scraper](https://userisaziz.github.io/google-maps-leads-scraper/)** — the download page, published from `website/` to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main` that touches it.

The page is one file, `website/index.html`, with inline CSS and scripts and no build step or library — a port of the [8B "IT support" template](https://github.com/8bsite/it-support-website-template) (MIT, `website/TEMPLATE-LICENSE`), recoloured to the app's blue and rewritten around this product. `website/AGENTS.md` records what may and may not be changed; `website/CREDITS.md` lists the font and image licences and where every number on the page came from.

Two parts of it are live rather than written down:

- The download rows ask the GitHub releases API for the current artifacts, so publishing a release updates the filenames and sizes without a deploy.
- The cost estimator is `app/src/main/scraper/grid.ts` transcribed into the page, so the tile count it prints is the count the app would plan. 2.5 km at 25.2°N gives 36 tiles, 12 km at 26.3°N gives 812 — the same numbers as the finished jobs in the table above.

Preview it with `python3 -m http.server` in `website/` and open `http://localhost:8000`. The four screenshots are fetched from `raw.githubusercontent.com` on `main`, so they only appear once `assets/screen-*.jpg` are pushed; locally they render as empty frames.

---

## 📦 Releases

Binaries are published as [GitHub Releases](https://github.com/userisaziz/google-maps-leads-scraper/releases).

Current and future builds (2.4.0+) are named:

| Platform | Asset |
|----------|-------|
| **Windows x64** | `GoogleMapsLeadsScraper-Setup-<version>.exe` |
| **macOS Apple Silicon** | `GoogleMapsLeadsScraper-<version>-arm64.dmg` |
| **macOS Intel** | `GoogleMapsLeadsScraper-<version>-x64.dmg` |
| **Linux x64** | `GoogleMapsLeadsScraper-<version>.AppImage` |

The app was branded **MapReach** up to and including v2.3.0, so the newest published release still carries those names: [`MapReach-2.3.0-arm64.dmg`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-2.3.0-arm64.dmg) · [`MapReach-2.3.0-x64.dmg`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-2.3.0.dmg) · [`MapReach-Setup-2.3.0.exe`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-Setup-2.3.0.exe) · [`MapReach-2.3.0.AppImage`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-2.3.0.AppImage).

Renaming the app changed nothing about where your data lives: jobs stay in `~/.gmaps-scraper/` and an upgraded install finds them.

---

## ⚠️ Installation troubleshooting

The app is not code-signed or notarized, so your operating system may show a security warning on first launch. This is normal for open-source apps distributed outside official app stores.

### macOS — "Apple could not verify…" / "…is damaged"

> "Apple could not verify 'Google Maps Leads Scraper' is free of malware that may harm your Mac or compromise your privacy."
> Or: "Google Maps Leads Scraper is damaged and can't be opened. You should move it to the Trash."

Both messages mean the same thing — Gatekeeper blocked the app because it isn't code-signed. Fix it by removing the quarantine attribute:

1. Open the `.dmg` and drag the app to **Applications**.
2. When the warning appears, click **Cancel** (do *not* move to Trash).
3. Open **System Settings → Privacy & Security**.
4. Scroll down — you'll see *"Google Maps Leads Scraper was blocked…"*. Click **Open Anyway**.
5. Click **Open** in the confirmation dialog.

The warning only appears once. Subsequent launches work normally.

**Alternative (Terminal)** — after dragging the app to Applications:

```bash
xattr -cr "/Applications/Google Maps Leads Scraper.app"
```

> Still in Downloads: `xattr -cr ~/Downloads/"Google Maps Leads Scraper.app"`
> Older MapReach builds: `xattr -cr /Applications/MapReach.app`

### Windows — "Windows protected your PC"

> "Microsoft Defender SmartScreen prevented an unrecognized app from starting."

1. Run the `GoogleMapsLeadsScraper-Setup-<version>.exe` installer.
2. When the SmartScreen dialog appears, click **More info**.
3. Click **Run anyway** at the bottom of the dialog.
4. Proceed with installation as normal.

### Linux — AppImage won't launch

```bash
chmod +x GoogleMapsLeadsScraper-*.AppImage
./GoogleMapsLeadsScraper-*.AppImage
```

If your file manager blocks it, right-click → **Properties** → **Permissions** → check **Allow executing file as program**.

---

<div align="center">

**Built with Electron + Patchright + React**

</div>

---

## 📄 License

[MIT](LICENSE) © 2026 Abdul Aziz. Use it, change it, ship it.

Scraping Google Maps may breach Google's terms of service. You are responsible for how you use the data and for complying with the laws that apply to you, including privacy and anti-spam rules when you contact the businesses you find.

---

## Watch it work

**Launch video (31 s, with sound):** [`assets/launch-video.mp4`](https://github.com/userisaziz/google-maps-leads-scraper/blob/main/assets/launch-video.mp4) — a real scan, start to finish, with the run's own numbers. Built with [HyperFrames](https://github.com/heygen-com/hyperframes); the project and sound credits are in [`launch/video`](launch/video).

[![Launch video: one Google Maps search stops at 100 places, so the app searches tile by tile](assets/launch-video-poster.jpg)](https://github.com/userisaziz/google-maps-leads-scraper/blob/main/assets/launch-video.mp4)

This is the app scanning 2.5 km of Dubai, one tile at a time. The tile being searched is the one lit up in the grid; every pin that appears is a business that came out of that tile.

![Tile-by-tile scan: tiles light up, leads stream in](assets/scan-tiles.gif)

**Full recording, uncut (108 s, 1280p):** [`assets/scan-tiles.mp4`](https://github.com/userisaziz/google-maps-leads-scraper/raw/main/assets/scan-tiles.mp4)

The same run, finished — the live board on the right counts leads, emails, tile coverage and enrichment while the activity log narrates each tile:

![Completed scan: 224 leads from 36 base tiles](assets/screenshot.png)

<details>
<summary>What that run actually produced (real numbers, straight out of the app's own database)</summary>

| | |
|---|---|
| Query | one keyword, `cafes in Dubai`, 2.5 km radius, **Quick** strategy |
| Tile searches | 36 base tiles (0.78 km each) + 16 refinement tiles (0.39 km each) = **52** |
| Raw place results returned | **5,200** |
| Unique leads kept after dedupe | **224** (96 % of raw results were duplicates across overlapping tiles) |
| With phone | **210** |
| With email (found on the business's own site) | **88** |
| Wall clock | **106 seconds** |

A second, real job shows the other extreme: `valve company`, 812 tiles, 5,076 raw results, **13** unique leads — a narrow B2B niche where the map genuinely holds few businesses. The engine reports the same honest coverage either way; it does not pad a thin area with junk.

</details>

### The screens

Every image here is a capture of the running app on real data — no mockups.

| | |
|---|---|
| ![New scan: keywords, strategy, centre and the cost plate reading 569 tile searches and 1,138–5,690 leads](assets/screen-scrape.jpg) | **Configure.** Keywords, strategy, centre, radius — and the plate bottom-left is the planner's own arithmetic *before you start*: 569 tile searches for this circle, and the lead range that implies. |
| ![Jobs: eleven completed scans with lead counts, email counts and tile coverage](assets/screen-jobs.jpg) | **The record.** Every job with its leads, emails and how many tiles it walked. Paused or interrupted jobs resume from the last tile, not from the beginning. |
| ![Dashboard: eleven jobs, all completed, with the five most recent below](assets/screen-dashboard.jpg) | **Overview.** Totals first, then the recent list. Light follows the platform, dark is one toggle away. |
| ![Settings: theme, browser detection, block-avoidance guidance and the data folder button](assets/screen-settings.jpg) | **Settings.** Which browser it will drive, how to stay inside Google's rate limits, and a button that opens the SQLite folder on disk. |

> The four screens above are the shipped look: the Apple HIG colourway — hairline borders, rounded controls, system type, state tags as colour washes. The recording and the finished-scan still at the top were captured before that change, in the previous Wayfind colourway; the layout, panels, numbers and behaviour are identical, the borders are heavier.

---

## Architecture

Three layers, one process boundary, one file format in between (SQLite).

```
┌──────────────────────────── Electron main process ────────────────────────────┐
│  ipc.ts ── the only surface the UI may call (scrape:start / pause / resume /   │
│            results / tiles / summary / export, app:info, proxy health, …)      │
│    │                                                                           │
│    ├─ scraper/engine.ts ─── owns one job's lifecycle: plan → scan → enrich →   │
│    │                        checkpoint → finish, plus pause/resume/cancel      │
│    │   ├─ grid.ts / grid-scan.ts ── circle-clipped tile grid, centre-out       │
│    │   │                          ordering, re-plan one zoom finer, split a   │
│    │   │                          saturated tile into four                     │
│    │   ├─ cell-search.ts / search-job.ts ── one tile → one Maps search,        │
│    │   │                          HTTP-first, browser only when needed        │
│    │   ├─ pipeline.ts / bounded-set.ts ── bounded worker queue: enrichment     │
│    │   │                          runs while scanning continues               │
│    │   ├─ http-enrich.ts / site-extract.ts / website-scraper.ts ── mailto,    │
│    │   │                          text, JSON-LD, Cloudflare-obfuscated emails,│
│    │   │                          contact/team pages, MX check on the domain  │
│    │   ├─ resilience.ts ── classifies every search (ok, empty, consent, 429,  │
│    │   │                  captcha, block, parse, network) and decides retry,  │
│    │   │                  cool-down or job pause                              │
│    │   ├─ browser.ts / identity.ts ── Patchright driving your real Chrome;    │
│    │   │                  one warmed identity (cookies, consent) per exit IP   │
│    │   ├─ proxy.ts ── http/https/socks5 with auth, health-checked per proxy     │
│    │   └─ csv-writer.ts / reviews.ts / telemetry.ts / tile-log.ts              │
│    │                                                                           │
│    └─ store/ ── better-sqlite3 (synchronous, WAL): jobs.db · scan.db ·        │
│                 reviews.db · telemetry.db                                      │
└───────────────── preload/index.ts: contextBridge, onEvent(channel) ───────────┘
                                    │  typed IPC, no node in the page
┌──────────────────────────── Renderer (React 18) ──────────────────────────────┐
│  views/  dashboard · map (Leaflet) · jobs · settings                           │
│  components/  scrape-config-panel · live-scan (the board) · grid-overlay ·     │
│               results-dialog · ui/* (Radix primitives)                         │
│  hooks/  TanStack Query for reads, useLiveScan for the pushed event stream     │
└───────────────────────────────────────────────────────────────────────────────┘
```

**Why it is shaped like this**

- **The main process does all the work; the renderer is a viewer.** Nothing about scraping, the filesystem or the network is reachable from the page (`contextIsolation: true`, `nodeIntegration: false`). The UI can only call the channels in `ipc.ts` and subscribe to events.
- **SQLite is the job's memory, not the app's.** Every tile result and every lead is written the moment it arrives. Closing the app mid-scan, a power cut, or a crash leaves the job `interrupted`, and Resume continues from the last checkpointed tile — that is why there is no in-memory queue that a restart could lose.
- **Scanning and enrichment are decoupled.** The scanner's job is tile searches; enrichment (visiting each business's website for an email) happens in a bounded worker pool fed by the same pipeline. That is why the first leads show up within seconds rather than after the last tile.
- **Failure is a typed outcome, not an exception.** `resilience.ts` records *why* a tile failed, and the UI paints that reason (the colour of the tile, and the reason line under a paused job). A 429 honours `Retry-After`; repeated blocks pause the job and auto-resume after 20–60 minutes instead of hammering Google.

### Where your data lives

Everything stays on your machine in `~/.gmaps-scraper/`:

| File | Holds |
|------|-------|
| `jobs.db` | one row per job: name, config (keywords, centre, radius, strategy, proxies), status, failure reason |
| `scan.db` | `tiles` (per-tile status, zoom, size, results, new results, attempts, HTTP code) and `places` (one row per unique lead) |
| `reviews.db` | review history for jobs with *Monitor reviews* on |
| `telemetry.db` | run statistics used by the Dashboard |
| `identities/` | the warmed browser profile per exit IP |

**Open the folder from the app:** Settings → Open data folder.

---

## How a scan runs

1. **Plan.** Your radius and strategy become a grid. Tiles outside the circle are dropped; the grid is walked centre-outwards, so the most valuable area is covered first if you stop early.
2. **Search a tile.** One Maps request per tile, HTTP-first. The response already carries name, category, phone, website, address, lat/lng, rating, review count, hours, place ID and more — no per-business page load.
3. **Dedupe.** A place already seen in an overlapping tile is not counted again. In the filmed run above, 5,200 raw results became 224 unique leads.
4. **Refine when a tile is saturated.** If a tile returns a full page and the results are genuinely packed inside it, the engine splits it into four finer tiles (or re-plans the area one zoom finer) so nothing hides behind the result cap. That is where the "refine" tiles in the log come from.
5. **Enrich in parallel.** A worker pool visits each business's own website — `mailto:` links, visible text, JSON-LD, Cloudflare-obfuscated addresses, then `/contact` and `/team` — and checks the email domain has MX records. A real browser is launched only for sites that need JavaScript.
6. **Checkpoint continuously.** Tile status and lead rows are written as they happen; the map, the counters and the activity log are driven by those same events.
7. **Finish, or pause honestly.** Completion, cancellation, a rate-limit pause with a countdown, or an `interrupted` job after the app closed — each is a distinct state in the Jobs table with a reason you can read.

### Strategies

The strategy is the coverage/speed dial. Zoom sets tile size; depth is how far each search is scrolled.

| Strategy | Zoom | Scroll depth | Mode | Trade-off |
|----------|------|--------------|------|-----------|
| Quick | 14 | 3 | fast mode (reduced payload) | fastest, basic fields |
| Standard | 15 | 10 | full | balanced coverage and speed |
| Detailed | 16 | 20 | full | denser grid, deeper scroll |
| Deep | 17 | 40 | full | maximum coverage, slowest |

---

## What you get per lead

Each scraped business includes 30+ data points:

| Data | Details |
|------|---------|
| Business Info | Name, category, description, status, price range |
| Contact | Phone, website, emails (from the website), additional phones |
| Location | Full address, lat/lng, plus code, timezone, street view URL |
| Social & Web | Social media profiles, website description, key people |
| Ratings | Overall rating, review count; per-rating breakdown and sub-ratings with *Full place pages* |
| Reviews | Review snippets with *Full place pages*; full review history with *Monitor reviews* |
| Hours | Opening hours per day, popular times heatmap |
| Media | Photos, thumbnails, menu links, reservation & ordering links |
| Metadata | Google Maps link, place ID, CID, credit cards accepted; owner info with *Full place pages* |

---

## Features

### Scraping engine

| Feature | Description |
|---------|-------------|
| Live tile map | Every grid tile shows its status, result count, HTTP code and retries in real time; the board shows leads, emails found, ETA and an activity log |
| Checkpoint & resume | Tiles and leads are saved in SQLite as they happen. Pause / Resume, crash and restart recovery (`interrupted` jobs), resume after a time limit |
| Adaptive grid | Circle-clipped, centre-out tiles; dense areas re-plan one zoom finer, and tiles whose results are genuinely packed inside them split into four |
| Full details without page visits | Name, phone, website, address, hours, rating, categories, place ID and more come straight out of the search response |
| Streaming pipeline | Leads are enriched by parallel workers while scanning continues, so the first leads arrive in seconds |
| HTTP-first website enrichment | Emails from mailto, text, JSON-LD and Cloudflare-protected addresses; phones, socials, contact and team pages; email domains checked for MX records; browser fallback only for JavaScript-only sites |
| Optional full place pages | Owner, review snippets and rating breakdown (slower), plus review monitoring across runs |
| Exports | Paged results view with filters; CSV export with Excel-friendly UTF-8 |

### Resilience & anti-detection

| Feature | Description |
|---------|-------------|
| Real browser fingerprint | Uses your installed Google Chrome when available, through Patchright (a patched Playwright without the usual automation leaks), with a user agent that matches the browser exactly |
| Persistent sessions | One warmed browser identity (cookies, consent) per exit IP, reused across keywords and jobs |
| Clear failure reasons | Every search is classified (ok, empty, consent, 429, CAPTCHA, block page, parse error, network) and logged per tile |
| Smart blocking response | Consent walls are accepted automatically; 429s honour `Retry-After`; repeated blocks pause the job and auto-resume after 20–60 min instead of hammering Google |
| Proxies | http / https / socks5 with username and password; each proxy health-checked with a reason (auth, blocked, unreachable). Website checks go direct, saving proxy bandwidth |
| Browser crash recovery | Relaunches the browser and continues |
| Chrome-TLS HTTP (`impit`) | Optional search transport and website client that sends Chrome's own TLS, HTTP/2 and header fingerprint, with no browser process |
| Bot-detector check | Settings → Plugins (or `npm run probe -- --detectors`) runs public fingerprint test pages against the shipped browser; a weekly CI job catches regressions |

### Plugins and integrations

Every swappable piece is a plugin with its licence and platforms declared, and Settings → Plugins only offers what can run on your machine. Full design and measurements: [`docs/PLUGINS_PLAN.md`](docs/PLUGINS_PLAN.md).

| Kind | Plugins |
|------|---------|
| HTTP client | Node fetch (default) · **impit** (Chrome TLS impersonation, bundled) |
| Browser engine | **Chrome via Patchright** (default) · Camoufox (Firefox, one-click download inside the app with a progress bar) |
| Exporter | CSV · JSON · NDJSON · Webhook (HMAC-signed) · HubSpot · Google Sheets. Any of them can run automatically when a job completes |
| AI agents (MCP) | The app serves MCP on `127.0.0.1` with a token: agents can find and filter leads, export them, and start, pause or stop scans. Claude Desktop can use a read-and-export stdio server |

Connect Claude Code to the running app (Settings → Plugins → AI agents copies this with your token):

```bash
claude mcp add --transport http google-maps-leads http://127.0.0.1:7823/mcp \
  --header "Authorization: Bearer <token>"
```

### Desktop app

| Feature | Description |
|---------|-------------|
| Cross-platform | Windows (x64), macOS (Intel + Apple Silicon), Linux (AppImage) |
| Interactive map | Pick the centre by clicking, drag the marker, see coverage and the tile grid in Leaflet |
| Dark / light theme | System-aware toggle, applied to the map's own marks as well |
| Auto-update | Built-in updater checks GitHub Releases |

---

## Tech stack

| Layer | Technology |
|-------|------------|
| Desktop shell | Electron 33 |
| Frontend | React 18, Vite 6, Tailwind CSS 4, Radix UI, TanStack Query |
| Scraping | Patchright (patched Playwright) driving Google Chrome; plain HTTP for search and websites |
| Data parsing | Cheerio, Zod validation |
| Storage | better-sqlite3: jobs, checkpoint (tiles + leads), reviews, telemetry |
| Map UI | Leaflet + react-leaflet |
| Testing | Vitest |

---

## Getting started

### Prerequisites

- **Node.js** 20+
- **npm**

### Development

```bash
cd app
npm ci
npm run dev
```

This compiles the main/preload processes, starts the Vite dev server, and launches Electron with hot reload. Scraping uses your installed Google Chrome if present (recommended); otherwise install the built-in browser from Settings.

### Build

```bash
npm run build:mac     # macOS (Intel + Apple Silicon)
npm run build:win     # Windows x64
npm run build:linux   # Linux AppImage
npm run build:all     # everything
```

Artifacts land in `app/release/` and are named `GoogleMapsLeadsScraper-…` (see [Releases](#releases)).

### Test

```bash
npm test              # all tests (fetches a Node build of SQLite on first run)
npm run typecheck     # renderer, main and preload
npm run lint          # ESLint (type-aware)
npm run format:check  # Prettier
```

CI runs all of these on every pull request.

### Block probe

```bash
npm run probe -- --keyword "dentist" --lat 25.08 --lon 55.14 --tiles 20
npm run probe -- --keyword x --lat 25.08 --lon 55.14 --fingerprint   # what Google can see about the browser
npm run probe -- --keyword "cafe" --lat 25.08 --lon 55.14 --transport all   # api vs page vs impit
npm run probe -- --detectors --out detector-report                        # bot-detector pages, no Google traffic
```

Scans a few tiles with no retries and prints each search's outcome, HTTP status, size and latency, stopping early if Google starts blocking. Use it to check whether a connection or proxy is being rate-limited before running a big job.

---

## Project structure

```
├── app/                        Electron desktop application
│   ├── src/
│   │   ├── main/
│   │   │   ├── scraper/        engine, grid, cell search, pipeline, enrichment,
│   │   │   │                   browser, identity, proxies, resilience, csv, reviews
│   │   │   ├── store/          SQLite persistence (jobs, scan checkpoint, reviews)
│   │   │   ├── probe.ts        Block/fingerprint probe CLI
│   │   │   ├── ipc.ts          IPC handlers (renderer ↔ main)
│   │   │   └── updater.ts      Auto-update logic
│   │   ├── preload/            Context bridge
│   │   └── renderer/           React UI (views, components, hooks)
│   ├── electron-builder.yml    Packaging, targets, artifact names, publish config
│   └── scripts/                Build helpers (browser bundling)
├── website/                    Download landing page (GitHub Pages)
├── rust/mapreach/              The same engine as a browserless Rust crate + CLI
│                               (Phase 3 of the rewrite plan: Google over plain
│                               HTTP with a Chrome TLS fingerprint, no Electron)
├── assets/                     README and website images, plus the scan recording
├── docs/                       Reviews, measurements and the Rust/Tauri plan
└── .github/workflows/          CI (checks on every PR), releases, website deploy
```

---

## Website

**[userisaziz.github.io/google-maps-leads-scraper](https://userisaziz.github.io/google-maps-leads-scraper/)** — the download page, published from `website/` to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main` that touches it.

The page is one file, `website/index.html`, with inline CSS and scripts and no build step or library — a port of the [8B "IT support" template](https://github.com/8bsite/it-support-website-template) (MIT, `website/TEMPLATE-LICENSE`), recoloured to the app's blue and rewritten around this product. `website/AGENTS.md` records what may and may not be changed; `website/CREDITS.md` lists the font and image licences and where every number on the page came from.

Two parts of it are live rather than written down:

- The download rows ask the GitHub releases API for the current artifacts, so publishing a release updates the filenames and sizes without a deploy.
- The cost estimator is `app/src/main/scraper/grid.ts` transcribed into the page, so the tile count it prints is the count the app would plan. 2.5 km at 25.2°N gives 36 tiles, 12 km at 26.3°N gives 812 — the same numbers as the finished jobs in the table above.

Preview it with `python3 -m http.server` in `website/` and open `http://localhost:8000`. The four screenshots are fetched from `raw.githubusercontent.com` on `main`, so they only appear once `assets/screen-*.jpg` are pushed; locally they render as empty frames.

---

## Releases

Binaries are published as [GitHub Releases](https://github.com/userisaziz/google-maps-leads-scraper/releases).

Current and future builds (2.4.0+) are named:

| Platform | Asset |
|----------|-------|
| Windows x64 | `GoogleMapsLeadsScraper-Setup-<version>.exe` |
| macOS Apple Silicon | `GoogleMapsLeadsScraper-<version>-arm64.dmg` |
| macOS Intel | `GoogleMapsLeadsScraper-<version>-x64.dmg` |
| Linux x64 | `GoogleMapsLeadsScraper-<version>.AppImage` |

The app was branded **MapReach** up to and including v2.3.0, so the newest published release still carries those names: [`MapReach-2.3.0-arm64.dmg`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-2.3.0-arm64.dmg) · [`MapReach-2.3.0-x64.dmg`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-2.3.0.dmg) · [`MapReach-Setup-2.3.0.exe`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-Setup-2.3.0.exe) · [`MapReach-2.3.0.AppImage`](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest/download/MapReach-2.3.0.AppImage).

Renaming the app changed nothing about where your data lives: jobs stay in `~/.gmaps-scraper/` and an upgraded install finds them.

---

## Installation troubleshooting

The app is not code-signed or notarized, so your operating system may show a security warning on first launch. This is normal for open-source apps distributed outside official app stores.

### macOS — "Apple could not verify…" / "…is damaged"

> "Apple could not verify 'Google Maps Leads Scraper' is free of malware that may harm your Mac or compromise your privacy."
> Or: "Google Maps Leads Scraper is damaged and can't be opened. You should move it to the Trash."

Both messages mean the same thing — Gatekeeper blocked the app because it isn't code-signed. Fix it by removing the quarantine attribute:

1. Open the `.dmg` and drag the app to **Applications**.
2. When the warning appears, click **Cancel** (do *not* move to Trash).
3. Open **System Settings → Privacy & Security**.
4. Scroll down — you'll see *"Google Maps Leads Scraper was blocked…"*. Click **Open Anyway**.
5. Click **Open** in the confirmation dialog.

The warning only appears once. Subsequent launches work normally.

**Alternative (Terminal)** — after dragging the app to Applications:

```bash
xattr -cr "/Applications/Google Maps Leads Scraper.app"
```

> Still in Downloads: `xattr -cr ~/Downloads/"Google Maps Leads Scraper.app"`
> Older MapReach builds: `xattr -cr /Applications/MapReach.app`

### Windows — "Windows protected your PC"

> "Microsoft Defender SmartScreen prevented an unrecognized app from starting."

1. Run the `GoogleMapsLeadsScraper-Setup-<version>.exe` installer.
2. When the SmartScreen dialog appears, click **More info**.
3. Click **Run anyway** at the bottom of the dialog.
4. Proceed with installation as normal.

### Linux — AppImage won't launch

```bash
chmod +x GoogleMapsLeadsScraper-*.AppImage
./GoogleMapsLeadsScraper-*.AppImage
```

If your file manager blocks it, right-click → **Properties** → **Permissions** → check **Allow executing file as program**.

---

<div align="center">

**Built with Electron + Patchright + React**

</div>

---

## License

[MIT](LICENSE) © 2026 Abdul Aziz. Use it, change it, ship it.

Scraping Google Maps may breach Google's terms of service. You are responsible for how you use the data and for complying with the laws that apply to you, including privacy and anti-spam rules when you contact the businesses you find.
