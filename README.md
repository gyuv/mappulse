<div align="center">

# Google Maps Leads Scraper

**Get every business in an area from Google Maps into one CSV. Free, open source, runs on your computer.**

[Download](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest) · [Website](https://userisaziz.github.io/google-maps-leads-scraper/) · [Watch the video](https://youtu.be/yD84kDkaM4c) · [Buy me a coffee](https://buymeacoffee.com/azizadnan3p)

[![Stars](https://img.shields.io/github/stars/userisaziz/google-maps-leads-scraper?style=social)](https://github.com/userisaziz/google-maps-leads-scraper/stargazers)
[![Release](https://img.shields.io/github/v/release/userisaziz/google-maps-leads-scraper)](https://github.com/userisaziz/google-maps-leads-scraper/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[![Launch video: find every business, tile by tile](assets/launch-video-poster.jpg)](https://youtu.be/yD84kDkaM4c)

</div>

## What it is

Google Maps stops one search at about 100 places. This desktop app gets past that limit: it splits the area you choose into a grid and searches it **tile by tile**. If a tile comes back full, it is split into four and searched again, so a crowded area is still covered.

For each business it then checks the business's own website for **emails and phone numbers**, and you export everything to **CSV**.

- **Free and open source** (MIT). No account, no licence key, no subscription.
- **No AI, no paid API.** The scan is plain, readable code: it searches Google Maps the way a browser does, checks websites for contact details, and writes to a local database. **You** pick the area, the keywords, the strategy and when to pause or stop. Nothing is guessed by a model.
- **Runs on your computer.** Your leads are stored on your machine in `~/.gmaps-scraper/`.
- **Windows, macOS and Linux.**

A real run: `cafes in Dubai`, 2.5 km, Quick strategy gave **224 unique leads, 88 with an email, in 106 seconds**.

![Tile-by-tile scan: tiles light up, leads stream in](assets/scan-tiles.gif)

## Highlights

- **Beats the 100-result limit.** Adaptive tile grid, circle-clipped and walked centre-out. Packed tiles split into four and are searched again.
- **Full details from one request.** Name, phone, website, address, coordinates, rating, hours, category and place ID come from the search response. No page-by-page visiting.
- **Emails from the business's own site.** `mailto:` links, visible text, JSON-LD, Cloudflare-obfuscated addresses, `/contact` and `/team` pages, and an MX check on the domain.
- **Never loses progress.** Every tile and lead is checkpointed to SQLite as it arrives. Pause, close the app, crash, or reboot: Resume picks up at the last finished tile.
- **Knows why a tile failed.** Each search is classified (ok, empty, consent, 429, CAPTCHA, block page, network) and the job pauses and resumes itself when Google pushes back.
- **Real browser fingerprint.** Uses your installed Google Chrome through Patchright (a patched Playwright that drops the usual automation leaks), with an optional Chrome-TLS HTTP client (impit) that needs no browser process.
- **Campaigns for whole cities.** Outline a place, see the chunk count and time estimate before anything starts, and export one de-duplicated CSV.
- **Plugins, not hard-coded choices.** HTTP client, browser engine and exporters are swappable, and Settings → Plugins only offers what runs on your machine.
- **Optional MCP server.** Agents such as Claude Code can drive it through [Model Context Protocol](https://modelcontextprotocol.io). Off by default.

## Download

Get the latest build from the [Releases page](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest):

| Your system | File |
|---|---|
| Windows | the `.exe` installer |
| macOS, Apple Silicon (M1 and later) | the `.dmg` with `arm64` in the name |
| macOS, Intel | the other `.dmg` |
| Linux | the `.AppImage` |

Releases up to v2.3.0 are named `MapReach-…`, the app's old name. Newer builds are named `GoogleMapsLeadsScraper-…`. It is the same app.

**Updating.** Windows and Linux update in the background. On macOS the builds are not code-signed, and macOS refuses to install an unsigned update, so **Settings → Check for Updates** tells you a new version exists and opens its download page: download it and replace the app. Your jobs and leads are kept, because they live in `~/.gmaps-scraper/`, not in the app.

**The first launch shows a security warning.** The builds are not code-signed, so macOS and Windows warn you. This is normal for open-source apps and takes one extra click to get past: see [Installation troubleshooting](docs/INSTALL-TROUBLESHOOTING.md).

## Use it in five steps

1. Open the app and go to **New Scrape**.
2. Type one or more keywords, one per line (for example `cafes in Dubai`).
3. Click the map to set the centre, and choose a radius.
4. Pick a strategy (see below) and press **Start scan**. The plate at the bottom shows how many tile searches it will make before you start.
5. When it finishes, open **Results** and press **Export CSV**.

A job you pause, or one that is interrupted, resumes from the last tile it finished.

![Completed scan: 224 leads from 36 base tiles](assets/screenshot.png)

## Strategies

The strategy trades speed against coverage.

| Strategy | What you get |
|---|---|
| **Quick** | Fastest. Basic fields. |
| **Standard** | Balanced coverage and speed. Start here. |
| **Detailed** | Denser grid and deeper scrolling. |
| **Deep** | Maximum coverage. Slowest. |

Start small: one keyword and a 1 to 3 km radius, and watch the tile map. Google limits how fast one connection can search. If it pushes back, the job pauses and resumes by itself after a cool-down.

## What you get for each lead

Name, category, phone, website, **emails found on the business's own site**, full address and coordinates, rating and review count, opening hours, social links, and a link back to Google Maps: 30+ fields in all. The full list is in [Features](docs/FEATURES.md).

## Scan a whole city

One scan is one circle. To cover a city or a larger area, use a **campaign**: one area scanned as a group of scans that run one after another.

![Campaigns view: plan a city, follow its chunks on one map](assets/screen-campaigns.png)

A running campaign on one map: each circle is a chunk, coloured by its state. The card shows completed, paused and cancelled chunks, the leads and emails found so far, and the coverage of planned tiles, with Resume all, Cancel and Export CSV.

![A campaign in progress: chunks on the map, coverage and export](assets/screen-campaign-running.png)

1. Open **Campaigns**, give it a name and keywords.
2. Type a place (its outline comes from OpenStreetMap) or load a GeoJSON file, and check the outline on the map.
3. The app shows how many chunks it needs, how many tile searches that is and roughly how long it would take, before anything starts. Press **Start campaign**.
4. Follow every chunk on one map, check the **coverage** (including full tiles that could not be split finer, where businesses may be missing), pause or resume them all, and export **one CSV** with each business once, only those inside the outline.

You can also group scans you already made: in **Jobs**, tick two or more and press **Group as campaign**. **Ungroup** takes them apart again; nothing is started or stopped, and your leads are kept.

Scans run as many at a time as **Settings → Plugins → Scans at once** allows (default 1), so a long list does not overload your computer or make Google push back sooner.

A whole province is far too many searches: the app refuses an area that needs more than 200 chunks. Start with a city, check the results, then add the larger towns. [How campaigns work, and their limits](docs/CAMPAIGNS_PLAN.md).

## Plugins and exporters

Every swappable part is a plugin with its licence and platforms declared. **Settings → Plugins** only offers what can run on your machine.

| Kind | Plugins |
|------|---------|
| **Browser engine** | Chrome via Patchright (default) · Camoufox (Firefox, downloaded in-app with a progress bar) |
| **HTTP client** | Node fetch (default) · impit (Chrome TLS and HTTP/2 fingerprint, bundled) |
| **Exporters** | CSV (42 columns, Excel-friendly UTF-8) · JSON · NDJSON · Webhook (HMAC-signed) · HubSpot · Google Sheets |
| **Automation** | Any exporter can run automatically when a job completes |
| **AI agents** | MCP server on `127.0.0.1` with a bearer token · stdio server for Claude Desktop and Cursor (read and export only) |

## Use it from an AI agent (optional)

You do not need this. The scraper works on its own.

If you want an agent to do the leads work for you, the app serves [MCP](https://modelcontextprotocol.io) on your own computer. An agent such as Claude Code can list and filter leads, export them, and start, pause, resume or cancel scans and campaigns. It is off until you turn it on in **Settings → Plugins → AI agents**, which also copies the connection command with your token:

```bash
claude mcp add --transport http google-maps-leads http://127.0.0.1:7823/mcp \
  --header "Authorization: Bearer <token>"
```

Tools include `list_jobs`, `get_job`, `start_scan`, `pause_job`, `resume_job`, `cancel_job`, `query_leads`, `export_leads`, `plan_campaign` (size and time for a place, starts nothing), `start_campaign`, `campaign_coverage`, `export_campaign`, and `list_plugins`. The agent can only act through these tools, and the scan decisions stay in the app. [Campaign tools in detail](docs/CAMPAIGNS_PLAN.md).

## Tech stack

| Layer | Technology |
|-------|------------|
| **Desktop shell** | Electron 33, electron-builder, electron-updater |
| **Language** | TypeScript throughout (main, preload and renderer) |
| **UI** | React 18, Vite 6, Tailwind CSS 4, Radix UI, TanStack Query, Leaflet and react-leaflet, Sonner, lucide-react |
| **Scraping** | Patchright and Camoufox for browsers, impit and Node fetch for HTTP, Cheerio for HTML |
| **Validation** | Zod |
| **Storage** | better-sqlite3 (WAL): jobs, checkpoint, reviews, telemetry |
| **Agents** | `@modelcontextprotocol/sdk` |
| **Testing and lint** | Vitest, ESLint, Prettier, `tsc` typecheck |

There is also a browserless Rust version of the engine in [`rust/mapreach`](rust/mapreach): the same tile planner, checkpoint and block handling, with Google searched over plain HTTP using a Chrome TLS fingerprint. It is a library and CLI, not a desktop app. See [the rewrite plan](docs/RUST_REWRITE_PLAN.md).

## Build it yourself

You need Node.js 20+ and npm.

```bash
git clone https://github.com/userisaziz/google-maps-leads-scraper.git
cd google-maps-leads-scraper/app
npm ci
npm run dev
```

Run the tests with `npm test`, and typecheck, lint or package with the scripts in [Building and testing](docs/BUILDING.md). The Rust crate runs its own tests with `cargo test` from `rust/mapreach`.

**Want to contribute?** Read [Contributing](CONTRIBUTING.md) and the [Architecture](docs/ARCHITECTURE.md) notes first. The engine is split into small modules (grid, cell search, enrichment, resilience, browser, proxy), and the repo has `*.test.ts` files beside the code they test.

## More documentation

- [Features](docs/FEATURES.md): everything the app does, in detail
- [Architecture](docs/ARCHITECTURE.md): how it is built, where your data lives, the project layout
- [Plugins and MCP plan](docs/PLUGINS_PLAN.md): the design, and measured results
- [Campaigns](docs/CAMPAIGNS_PLAN.md): how city-wide scans work and their limits
- [Installation troubleshooting](docs/INSTALL-TROUBLESHOOTING.md): the macOS, Windows and Linux first-launch warnings
- [Building and testing](docs/BUILDING.md)
- [Website and releases](docs/WEBSITE-AND-RELEASES.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)

## Support

The app is free and open source. If it saves you time, you can [buy me a coffee](https://buymeacoffee.com/azizadnan3p) to support development.

## License

[MIT](LICENSE) © 2026 Abdul Aziz.

Scraping Google Maps may breach Google's terms of service. You are responsible for how you use the data and for following the laws that apply to you, including privacy and anti-spam rules when you contact the businesses you find.
