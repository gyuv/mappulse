# Building and testing

Back to the [README](../README.md).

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

Artifacts land in `app/release/` and are named `GoogleMapsLeadsScraper-…` (see [Website and releases](WEBSITE-AND-RELEASES.md)).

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
