# Plugins, MCP and anti-detection: plan and status

_2026-11-27 · branch `aziz-almabetter/plugins` · complements [`RUST_REWRITE_PLAN.md`](RUST_REWRITE_PLAN.md)_

The ground rule comes from the Rust plan's research (§1.2): on the one Google benchmark cell,
every stealth browser tested failed (Patchright headless 0%, Camoufox included). **HTTP-first is
the strategy; a browser is a fallback.** So this work makes every swappable piece a plugin you
can A/B test and measure, instead of betting the app on one "undetectable" tool.

## 1. What was evaluated

| Tool | Verdict | Why |
|---|---|---|
| [Lightpanda](https://github.com/lightpanda-io/browser) | **Dropped** | AGPL-3.0, so it can't ship in a distributed app, and no native Windows build. An adapter was built and worked (0.2 s start, rendered JS pages) but was removed. |
| [niespodd/browser-fingerprinting](https://github.com/niespodd/browser-fingerprinting) | Reference only | Reading list, no code, no licence. Its checks became the detector suite below. |
| [CloakBrowser](https://github.com/CloakHQ/CloakBrowser) | **Dropped** | MIT wrapper but a proprietary binary: a licence key per launch, and an OEM licence to offer it to customers. Removed rather than shipped behind a warning. |
| [impit](https://github.com/apify/impit) (Apache-2.0) | **Adopted, bundled** | Chrome TLS/HTTP2/header fingerprint from Node, proxies included. Measured JA4 `t13d1516h2…` (Chrome). |
| [Camoufox](https://github.com/daijro/camoufox) (MPL-2.0) | **Adopted, in-app download** | Firefox with C++-level fingerprint spoofing; a second identity family. The JavaScript ships in the app; the ~310 MB browser is downloaded from Settings → Plugins with a progress bar. |
| Playwright MCP / chrome-devtools MCP | Dev tooling | Attach to the Chrome the app drives when debugging selectors. Not shipped. |
| nodriver, zendriver, undetected-chromedriver, puppeteer-extra-stealth | Rejected | Python-only and/or AGPL/GPL, or unmaintained. |

## 2. What was built

### Plugin layer — `app/src/main/plugins/`

| File | Contents |
|---|---|
| `types.ts` | Contracts: `HttpClientPlugin`, `BrowserEnginePlugin` (roles `google` / `enrich`), `ExporterPlugin` (file / remote), plus metadata: licence, platforms, licence warning. |
| `registry.ts` | Lookup with **fallback + reason**: an unknown, unavailable or wrong-role plugin falls back to the default and the job log says why. A stale setting can't stop a job. |
| `http-clients.ts` | `node` (fetch) and `impit`. |
| `browser-engines.ts` | `patchright-chrome` (default) and `camoufox` (installable: download, progress, remove). |
| `exporters/` | `csv`, `json`, `ndjson`, `webhook` (HMAC-SHA256 `X-Leads-Signature`), `hubspot` (companies by domain + contacts by email + associations), `google-sheets` (service-account JWT signed with node:crypto, no Google SDK). |
| `settings.ts` | `~/.gmaps-scraper/plugins.json` (mode 0600). Exporter secrets sealed with the OS keychain (`safeStorage`), **opened only when an export runs**, so the keychain is never touched at startup. The renderer only ever sees `••••••••`. |
| `optional-module.ts` | Plugin download folder (`~/.gmaps-scraper/plugins`) and an ESM loader that works from the packaged app. |
| `export-runner.ts` | Streams a job's leads from SQLite in pages to any exporter. |

### Engine integration

- **New search transport `impit`**: browserless `tbm=map` with Chrome's TLS. Per-proxy sessions.
  Selectable per job or as the default in Settings.
- **Enrichment HTTP** goes through the selected client (`node` or `impit`).
- **Enrichment browser**: when it differs from the Google engine (e.g. Camoufox), it is launched
  lazily once per job and falls back to Chrome if it can't start or a page fails.
- **Google engine** is selectable; a non-default engine that fails to launch falls back to Chrome.
- Engines that spoof their own fingerprint (`managesFingerprint`) don't get our UA/viewport override.

### MCP — the app as a lead source for agents

- **HTTP** (`mcp/http-server.ts`): served by the running app on `127.0.0.1` with a bearer token
  (constant-time compare), Host pinned to localhost (DNS-rebinding guard), stateless.
  Tools: `list_jobs`, `get_job`, `query_leads`, `list_plugins`, `export_leads`, plus `start_scan`,
  `pause_job`, `resume_job` and `cancel_job` when "Allow agents to start/stop scans" is on.
  `start_scan` geocodes a place name (OpenStreetMap Nominatim) and maps a strategy preset.
- **stdio** (`mcp-cli.ts`): for Claude Desktop/Cursor; read and export only. It runs with the
  app's own Electron as Node (`ELECTRON_RUN_AS_NODE=1`) because the SQLite binding is built for
  Electron. Settings shows the exact command.
- `query_leads` filters in SQLite (JSON1): has email, phone or website; rating; review range;
  category; text; keyword; sort and paging. It returns compact leads, never reviews or images.

### Detector check

- `scraper/detectors.ts`, run by `npm run probe -- --detectors [--engine X] [--out DIR]`, from
  Settings → "Run bot-detector check", and weekly in `.github/workflows/fingerprint.yml`.
- **Local checks gate CI:** webdriver, headless tokens, UA ↔ client hints, `window.chrome`, plugins.
- **Remote pages are informational:** Sannysoft, rebrowser, CreepJS, BrowserScan and the
  Fingerprint playground. If a page changes, the verdict is `unknown`, never a pass.

### UI — `app/src/renderer/`

- **Settings → Plugins:**
  - engine and client pickers, with licence acceptance where required
  - exporter forms and auto-export on job completion
  - MCP on/off, port, status, "Copy Claude Code command", "Copy Claude Desktop config", token
    regeneration
  - the detector check
  - the installed-plugins list
- **Results → Export menu:** every exporter.
- **Scrape form:** gets the `impit` transport option.

### Rust — `rust/mapreach/src/plugins.rs`

- The same `PluginMeta` and `Exporter` shapes, plus `csv`, `json`, `ndjson` and `webhook`
  (byte-compatible body and signature).
- CLI: `mapreach plugins`, `mapreach export --format …`.
- Gaps: no HubSpot/Sheets and no browser engines; the Rust `Place` lacks city, country and people.

## 3. Measured on 2026-11-27 (Dubai, home IP)

| Check | Result |
|---|---|
| `impit` search, 3 tiles, 2 s apart | 3/3 `ok`, 100 results each, 0 blocks, ~1.5 s/tile, no browser |
| End-to-end scan started over MCP (`cafe`, 500 m, Quick, impit + impit) | 93 leads, 26 with email, completed in ~30 s |
| Camoufox in-app download | 313 MB in ~5 min; real byte progress, then a separate unpack phase; installs atomically (staged, checksum-verified) |
| Camoufox as a Google engine | 8/8 searches `ok` (api and page transports), 100 results each, no blocks |
| Camoufox detector check | CreepJS 6% "like headless" (Chrome headless: 44%); BrowserScan Normal; Fingerprint `not_detected`. Chromium-specific rebrowser tests don't apply to Firefox |
| Packaged app (`electron-builder --dir`) | Camoufox launches from the packaged build once `node_modules` ships unpacked (native SQLite can't read inside `app.asar`) |
| MCP HTTP auth | no token → 401, foreign Host → 403, valid → 9 tools |
| MCP stdio under Electron | initialize + `tools/list` + `list_jobs` OK, clean stdout |

**Detector check, system Chrome 158 via Patchright (headless):**

| Page | Result |
|---|---|
| Local checks | all pass |
| Sannysoft | pass |
| BrowserScan | Normal |
| Fingerprint playground | `bot: not_detected` |
| rebrowser | 1 red (`storagePartitioning`); the `workerConsistency` warning is fixed (§4.1) |
| CreepJS | 44% "like headless" |

## 4. Findings to act on (not changed in this branch)

1. ✅ **Fixed — `workerConsistency` (rebrowser):** the per-identity `locale` context option was a CDP
   override Web Workers don't see, so page and workers reported different languages — even for
   `hl=en` on an en-GB machine (page `en`, workers `en-GB,en-US,en`). The language is now set at
   launch with `--accept-lang` (non-English jobs only; English keeps Chrome's own setting), and
   contexts no longer override `locale`. Verified: page, workers and the Accept-Language header
   agree for `en`, `de` and `ar`; rebrowser now reports 15 green, no warnings.
2. **CreepJS 44% headless and `storagePartitioning`:** these come from headless mode. They match the
   plan's conclusion that the browser path is a fallback and "only ever a headed one" (§1.2).
3. **`impit` as the default transport:** it is measured as working, but only at low volume. Run the
   block-threshold probe (Rust plan §7.3) on a disposable exit before making it the default for
   everyone.

## 5. Installing Camoufox

Settings → Plugins → Engines → **Download** (about 310 MB, one time). Progress shows real bytes and
then "Verifying and unpacking…"; when it finishes the engine becomes selectable. **Remove** deletes
`~/.gmaps-scraper/plugins/camoufox`. No terminal, no redirect to a website. Downloads can't be
cancelled yet, and a window reload during a download loses the progress display (the download
itself continues).

## 6. Legal surface

Pluggable engines make it easy to add stronger evasion. Rust plan §7.1 still applies:
*Google v. SerpApi* accepted "misrepresenting the device, software, or location" as adequately
pled circumvention. Camoufox stays opt-in. Plugins whose licences we can't distribute under (AGPL
Lightpanda, proprietary CloakBrowser) are not in the app. Decide the commercial-use question before
shipping Camoufox to paying users.
