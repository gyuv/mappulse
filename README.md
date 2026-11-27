<div align="center">

# Google Maps Scraper

**Extract business leads from Google Maps — right from your desktop.**

A cross-platform Electron app that scrapes Google Maps for business data using adaptive grid search, website enrichment, proxy rotation, and anti-detection resilience.

[![Release](https://img.shields.io/github/v/release/userisaziz/gscrapper?label=release&color=22c55e)](https://github.com/userisaziz/gscrapper/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue)](https://github.com/userisaziz/gscrapper/releases)
[![License](https://img.shields.io/badge/license-Private-lightgrey)](#)

[Download](https://gscrapper.vercel.app) · [Features](#features) · [How It Works](#how-it-works) · [Lead Data](#what-you-get-per-lead) · [Getting Started](#getting-started) · [Installation Help](#installation-troubleshooting)

</div>

---

<div align="center">

![Google Maps Scraper UI](assets/screenshot_01.png)

</div>

---

## How It Works

1. **Set your target** — Enter business keywords (e.g. "restaurants", "dentists"), pick a location on the map, and set the radius. The map shows exactly which tiles will be searched.
2. **Watch it scan, tile by tile** — The area is split into a grid of tiles, scanned from the centre outwards. Each tile lights up on the map as it is searched: green (results), grey (empty), red (rate-limited), purple (CAPTCHA). Click any tile to see why it got its colour.
3. **Leads stream in** — Each business arrives with its Google details straight from the search response, and its website is checked for emails, phones and socials (plain HTTP first; a real browser only when a site needs JavaScript). Leads appear as pins within seconds of starting.
4. **Pause, quit, resume** — Every tile and lead is checkpointed. Pause any time, close the app, or lose power: Resume continues from the last tile. If Google blocks the connection, the job pauses itself and resumes automatically after a cool-down.
5. **Export** — View results in the app (filter by "has email") or export a CSV that opens cleanly in Excel, Sheets or your CRM.

---

## What You Get Per Lead

Each scraped business includes 30+ data points:

| Data | Details |
|------|---------|
| Business Info | Name, category, description, status, price range |
| Contact | Phone, website, emails (from website), additional phones |
| Location | Full address, lat/lng, plus code, timezone, street view URL |
| Social & Web | Social media profiles, website description, key people |
| Ratings | Overall rating, review count; per-rating breakdown and sub-ratings with *Full place pages* |
| Reviews | Review snippets with *Full place pages*; full review history with *Monitor reviews* |
| Hours | Opening hours per day, popular times heatmap |
| Media | Photos, thumbnails, menu links, reservation & ordering links |
| Metadata | Google Maps link, place ID, CID, credit cards accepted; owner info with *Full place pages* |

---

## Features

### Scraping Engine

| Feature | Description |
|---------|-------------|
| Live tile map | Every grid tile shows its status, result count, HTTP code and retries in real time; a side panel shows leads, emails found, ETA and an activity log |
| Checkpoint & resume | Tiles and leads are saved in SQLite as they happen. Pause / Resume, crash or restart recovery ("interrupted" jobs), and resume after the time limit |
| Adaptive grid | Circle-clipped, centre-out tiles; dense areas re-plan one zoom finer, and tiles whose results are genuinely packed inside them are split into four |
| Full details without page visits | Name, phone, website, address, hours, rating, categories, place ID and more come straight from the search response, with no per-place page load |
| Streaming pipeline | Leads are enriched by parallel workers while scanning continues, so the first leads arrive in seconds |
| HTTP-first website enrichment | Emails from mailto, text, JSON-LD and Cloudflare-protected addresses; phones, socials, contact and team pages; email domains checked for MX records; browser fallback only for JavaScript-only sites |
| Optional full place pages | Owner, review snippets and rating breakdown (slower), plus review monitoring across runs |
| Exports | Paged results view with filters; CSV export with Excel-friendly UTF-8 |

### Resilience & Anti-Detection

| Feature | Description |
|---------|-------------|
| Real browser fingerprint | Uses your installed Google Chrome when available, through Patchright (a patched Playwright without the usual automation leaks), with a user agent that matches the browser exactly |
| Persistent sessions | One warmed browser identity (cookies, consent) per exit IP, reused across keywords and jobs |
| Clear failure reasons | Every search is classified (ok, empty, consent, 429, CAPTCHA, block page, parse error, network) and logged per tile |
| Smart blocking response | Consent walls are accepted automatically; 429s honour Retry-After; repeated blocks pause the job and auto-resume after 20–60 min instead of hammering Google |
| Proxies | http / https / socks5 with username and password; each proxy is health-checked with a reason (auth, blocked, unreachable). Website checks go direct, saving proxy bandwidth |
| Browser crash recovery | Relaunches the browser and continues |

### Desktop App

| Feature | Description |
|---------|-------------|
| Cross-Platform | Windows (x64), macOS (Intel + Apple Silicon), Linux (AppImage) |
| Interactive Map | Pick search center and visualize coverage with Leaflet |
| Dark / Light Theme | System-aware theme toggle |
| Auto-Update | Built-in updater checks for new releases |

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Desktop Shell | Electron 33 |
| Frontend | React 18, Vite 6, Tailwind CSS 4, Radix UI, TanStack Query |
| Scraping | Patchright (patched Playwright) driving Google Chrome; plain HTTP for search and websites |
| Data Parsing | Cheerio, Zod validation |
| Storage | better-sqlite3: jobs, checkpoint (tiles + leads), reviews |
| Map UI | Leaflet + react-leaflet |
| Testing | Vitest |

---

## Getting Started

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
npm run build:mac     # macOS (Intel + ARM)
npm run build:win     # Windows x64
npm run build:linux   # Linux AppImage
```

Build artifacts land in `app/release/`.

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
```

Scans a few tiles with no retries and prints each search's outcome, HTTP status, size and latency, stopping early if Google starts blocking. Use it to check whether a connection or proxy is being rate-limited before running a big job.

---

## Project Structure

```
├── app/                        Electron desktop application
│   ├── src/
│   │   ├── main/              Main process
│   │   │   ├── scraper/       Engine, grid scanner, pipeline, search, enrichment, browser, proxies
│   │   │   ├── store/         SQLite persistence (jobs, checkpoint, reviews)
│   │   │   ├── probe.ts       Block/fingerprint probe CLI
│   │   │   ├── ipc.ts         IPC handlers (renderer ↔ main)
│   │   │   └── updater.ts     Auto-update logic
│   │   ├── preload/           Context bridge
│   │   └── renderer/          React UI (views, components, hooks)
│   └── scripts/               Build helpers (browser bundling)
├── website/                   Download landing page (Vercel + GitHub Pages)
├── assets/                    README images
├── docs/                      Review, measurements and the Rust/Tauri plan
└── .github/workflows/         CI (checks on every PR), releases, website deploy
```

---

## Website

Static download page with automatic OS detection. Live at [gscrapper.vercel.app](https://gscrapper.vercel.app) (also mirrored on GitHub Pages).

No build step — open `website/index.html` locally to preview.

---

## Releases

Binaries are published as [GitHub Releases](https://github.com/userisaziz/gscrapper/releases). The download page auto-detects the visitor's OS and links to the appropriate asset.

| Platform | Asset |
|----------|-------|
| Windows x64 | `Google-Maps-Scraper-Setup-x.x.x.exe` |
| macOS Apple Silicon | `Google-Maps-Scraper-x.x.x-arm64.dmg` |
| macOS Intel | `Google-Maps-Scraper-x.x.x.dmg` |
| Linux x64 | `Google-Maps-Scraper-x.x.x.AppImage` |

---

## Installation Troubleshooting

The app is not code-signed or notarized, so your operating system may show a security warning on first launch. This is normal for open-source apps distributed outside official app stores.

### macOS — "Apple could not verify…" / "MapReach is damaged"

> "Apple could not verify 'MapReach' is free of malware that may harm your Mac or compromise your privacy."
> Or: "MapReach is damaged and can't be opened. You should move it to the Trash."

Both messages mean the same thing — macOS Gatekeeper blocked the app because it isn't code-signed. Fix it by removing the quarantine attribute:

1. Open the `.dmg` and drag the app to **Applications**.
2. When the warning appears, click **Cancel** (do *not* move to Trash).
3. Open **System Settings → Privacy & Security**.
4. Scroll down — you'll see a message: *"MapReach was blocked…"*. Click **"Open Anyway"**.
5. Click **Open** in the confirmation dialog.

The warning only appears once. Subsequent launches work normally.

**Alternative (Terminal)** — after dragging the app to Applications:

```bash
xattr -cr /Applications/MapReach.app
```

> If the app is still in Downloads: `xattr -cr ~/Downloads/MapReach.app`

### Windows — "Windows protected your PC"

> "Microsoft Defender SmartScreen prevented an unrecognized app from starting."

1. Run the `.exe` installer.
2. When the SmartScreen dialog appears, click **"More info"**.
3. Click **"Run anyway"** at the bottom of the dialog.
4. Proceed with installation as normal.

### Linux — AppImage won't launch

1. Make the file executable:
   ```bash
   chmod +x Google-Maps-Scraper-*.AppImage
   ```
2. Run it:
   ```bash
   ./Google-Maps-Scraper-*.AppImage
   ```
3. If your file manager blocks it, right-click → **Properties** → **Permissions** → check **"Allow executing file as program"**.

---

<div align="center">

**Built with Electron + Patchright + React**

</div>
