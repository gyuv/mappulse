<div align="center">

# Google Maps Leads Scraper

**Get every business in an area from Google Maps into one CSV. Free, open source, runs on your computer.**

[Download](https://github.com/userisaziz/google-maps-leads-scraper/releases/latest) · [Website](https://userisaziz.github.io/google-maps-leads-scraper/) · [Watch the video](https://youtu.be/yD84kDkaM4c)

[![Stars](https://img.shields.io/github/stars/userisaziz/google-maps-leads-scraper?style=social)](https://github.com/userisaziz/google-maps-leads-scraper/stargazers)
[![Release](https://img.shields.io/github/v/release/userisaziz/google-maps-leads-scraper)](https://github.com/userisaziz/google-maps-leads-scraper/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[![Launch video: find every business, tile by tile](assets/launch-video-poster.jpg)](https://youtu.be/yD84kDkaM4c)

</div>

## What it is

Google Maps stops one search at about 100 places. This desktop app gets past that limit: it splits the area you choose into a grid and searches it **tile by tile**. If a tile comes back full, it is split into four and searched again, so a crowded area is still covered.

For each business it then checks the business's own website for **emails and phone numbers**, and you export everything to **CSV**.

- **Free and open source** (MIT). No account, no licence key, no subscription.
- **Runs on your computer.** Your leads are stored on your machine.
- **Windows, macOS and Linux.**

A real run: `cafes in Dubai`, 2.5 km, Quick strategy gave **224 unique leads, 88 with an email, in 106 seconds**.

![Tile-by-tile scan: tiles light up, leads stream in](assets/scan-tiles.gif)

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

1. Open **Campaigns**, give it a name and keywords.
2. Type a place (its outline comes from OpenStreetMap) or load a GeoJSON file, and check the outline on the map.
3. The app shows how many chunks it needs, how many tile searches that is and roughly how long it would take, before anything starts. Press **Start campaign**.
4. Follow every chunk on one map, check the **coverage** (including full tiles that could not be split finer, where businesses may be missing), pause or resume them all, and export **one CSV** with each business once, only those inside the outline.

You can also group scans you already made: in **Jobs**, tick two or more and press **Group as campaign**. **Ungroup** takes them apart again; nothing is started or stopped, and your leads are kept.

Scans run as many at a time as **Settings → Plugins → Scans at once** allows (default 1), so a long list does not overload your computer or make Google push back sooner.

A whole province is far too many searches: the app refuses an area that needs more than 200 chunks. Start with a city, check the results, then add the larger towns. [How campaigns work, and their limits](docs/CAMPAIGNS_PLAN.md).

## For AI agents

The app can serve [MCP](https://modelcontextprotocol.io) on your own computer, so an agent such as Claude Code can find and filter leads, export them, and start, pause or stop scans. It is off until you turn it on in **Settings → Plugins → AI agents**, which also copies the connection command with your token.

For a whole city the agent can call `plan_campaign` (size and time for a place, starts nothing), `start_campaign` (by place name, or from circles you chose), `campaign_coverage`, and `export_campaign`, plus pause, resume and cancel. [The full list](docs/CAMPAIGNS_PLAN.md).

## Build it yourself

You need Node.js 20+ and npm.

```bash
cd app
npm ci
npm run dev
```

Packaging, tests and the block-check tool are in [Building and testing](docs/BUILDING.md).

## More documentation

- [Features](docs/FEATURES.md): everything the app does, plugins and exporters
- [Architecture](docs/ARCHITECTURE.md): how it is built, where your data lives, the project layout
- [Installation troubleshooting](docs/INSTALL-TROUBLESHOOTING.md): the macOS, Windows and Linux first-launch warnings
- [Building and testing](docs/BUILDING.md)
- [Website and releases](docs/WEBSITE-AND-RELEASES.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE) © 2026 Abdul Aziz.

Scraping Google Maps may breach Google's terms of service. You are responsible for how you use the data and for following the laws that apply to you, including privacy and anti-spam rules when you contact the businesses you find.
