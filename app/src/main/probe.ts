/* eslint-disable no-console -- CLI output */
/**
 * Block probe — standalone CLI (no Electron) that answers:
 *   "Does Google block us because of the IP, or because of the client fingerprint?"
 *
 * It scans the same circle-clipped, centre-out tiles with two transports,
 * interleaved (tile 1 → api, tile 2 → page, …) so both share the same IP,
 * time window and area:
 *   api  — Playwright APIRequestContext (Node TLS + Chrome UA: the old engine path)
 *   page — fetch() inside a real Chromium page on google.com/maps
 *
 * No retries and no cooldowns: we want the raw outcome of each request.
 * A transport stops after 3 consecutive block outcomes, and the whole probe
 * stops if both are blocked, to avoid extending a block on your IP.
 *
 * Usage (after `npm run build:main`):
 *   npm run probe -- --keyword "dentist" --lat 25.0800 --lon 55.1400 \
 *     [--radius 2000] [--tiles 20] [--transport both|api|page] \
 *     [--delay 1500] [--hl en] [--proxy http://user:pass@host:port] [--headed]
 *     [--browser system-chrome|chromium|headless-shell] [--fingerprint]
 *     [--engine patchright-chrome|camoufox|cloakbrowser]
 *     [--transport all|api|page|impit]
 *
 * --fingerprint only prints what Google can see about the browser (UA, client
 * hints, webdriver flag, headless markers) and exits without searching.
 *
 * --detectors [--out DIR] [--hl de] visits public bot-detection pages (Sannysoft,
 * rebrowser, CreepJS, BrowserScan, Fingerprint) with the chosen engine, saves
 * screenshots + report.json, and exits non-zero if a local check fails
 * (webdriver flag, headless token, UA ↔ client-hint mismatch). No Google
 * traffic. Used by the fingerprint CI workflow.
 *
 * "impit" sends the search with Chrome's TLS/H2 fingerprint and no browser.
 */
import fs from "fs";
import path from "path";
import type { BrowserContext } from "patchright";
import { resolveBrowserEngine, resolveHttpClient } from "./plugins/registry";
import {
  identityContextOptions,
  inspectFingerprint,
  parseProxy as parseProxyUrl,
  type BrowserFlavor,
} from "./scraper/browser";
import {
  apiTransport,
  BLOCK_OUTCOMES,
  httpSessionTransport,
  pageTransport,
  searchCell,
  sleep,
  type SearchTransport,
  type SearchTransportKind,
} from "./scraper/cell-search";
import {
  boundingBoxFromCenter,
  cellSizeKmForZoom,
  clipAndOrderCells,
  generateCellsCapped,
} from "./scraper/grid";
import { summarizeTiles, type TileLogRecord } from "./scraper/tile-log";
import { runDetectors } from "./scraper/detectors";

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : "true";
}

async function launchEngine(proxy?: ReturnType<typeof parseProxyUrl>, hl?: string) {
  const forced = arg("browser") as BrowserFlavor | undefined;
  if (forced) process.env.GMAPS_BROWSER = forced;
  const engineId = arg("engine", "patchright-chrome");
  const engine = resolveBrowserEngine(engineId, "google");
  if (engine.fallbackReason) {
    console.error(`--engine ${engineId}: ${engine.fallbackReason}`);
    process.exit(2);
  }
  return engine.plugin.launch({ headless: arg("headed") !== "true", proxy, locale: hl });
}

async function detectors(): Promise<void> {
  const out = path.resolve(
    arg("out") ?? `detectors-${new Date().toISOString().replace(/[:.]/g, "-")}`
  );
  const launched = await launchEngine(undefined, arg("hl"));
  console.log(`engine: ${launched.engine} · ${launched.flavor} · ${launched.browser.version()}`);
  const ctx = await launched.browser.newContext(identityContextOptions(launched));
  try {
    const report = await runDetectors(() => ctx.newPage(), {
      engine: launched.engine,
      flavor: launched.flavor,
      outDir: out,
      onSite: (r) => console.log(`  ${r.verdict.padEnd(7)} ${r.name.padEnd(32)} ${r.detail}`),
    });
    console.log("\nlocal checks:");
    for (const c of report.local)
      console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.id.padEnd(16)} ${c.detail}`);
    console.log(`\nreport: ${path.join(out, "report.json")}`);
    if (!report.localOk) process.exitCode = 1;
  } finally {
    await ctx.close().catch(() => {});
    await launched.close();
  }
}

async function main(): Promise<void> {
  if (arg("detectors") === "true") return detectors();
  const keyword = arg("keyword");
  const lat = Number(arg("lat"));
  const lon = Number(arg("lon"));
  if (!keyword || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    console.error(
      'Usage: npm run probe -- --keyword "dentist" --lat 25.08 --lon 55.14 [--radius 2000] [--tiles 20] [--transport both|api|page] [--delay 1500] [--proxy URL] [--headed]'
    );
    process.exit(2);
  }
  const radius = Number(arg("radius", "2000"));
  const maxTiles = Number(arg("tiles", "20"));
  const delayMs = Number(arg("delay", "1500"));
  const hl = arg("hl", "en")!;
  const which = arg("transport", "both") as "both" | "all" | SearchTransportKind;
  const kinds: SearchTransportKind[] =
    which === "both" ? ["api", "page"] : which === "all" ? ["api", "page", "impit"] : [which];
  if (kinds.includes("impit") && resolveHttpClient("impit").fallbackReason) {
    console.error(`impit transport: ${resolveHttpClient("impit").fallbackReason}`);
    process.exit(2);
  }
  const zoom = 16;

  const cellSize = cellSizeKmForZoom(lat, zoom);
  const cells = clipAndOrderCells(
    generateCellsCapped(boundingBoxFromCenter(lat, lon, radius), cellSize, 2000),
    lat,
    lon,
    radius,
    cellSize
  ).slice(0, maxTiles);

  const proxyRaw = arg("proxy");
  const proxy = proxyRaw ? parseProxyUrl(proxyRaw) : undefined;
  const launched = await launchEngine(proxy, hl);
  const browser = launched.browser;
  console.log(`browser: ${launched.engine}/${launched.flavor} · ${browser.version()}`);

  const contexts: BrowserContext[] = [];
  const transports = new Map<SearchTransportKind, SearchTransport>();
  for (const kind of kinds) {
    const ctx = await browser.newContext(identityContextOptions(launched));
    contexts.push(ctx);
    const page = await ctx.newPage();
    const t =
      kind === "impit"
        ? httpSessionTransport(
            resolveHttpClient("impit").plugin.createSession(proxyRaw ? { proxyUrl: proxyRaw } : {}),
            hl
          )
        : kind === "page"
          ? pageTransport(page, hl)
          : apiTransport(ctx.request, page, hl);
    process.stdout.write(`warming ${kind}… `);
    await t.warmUp().then(
      () => console.log("ok"),
      (e) => console.log(`failed: ${e instanceof Error ? e.message : e}`)
    );
    transports.set(kind, t);

    if (arg("fingerprint") === "true") {
      let secChUa: string | undefined;
      page.on("request", (r) => {
        if (r.isNavigationRequest()) secChUa = r.headers()["sec-ch-ua"] ?? secChUa;
      });
      await page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
      const fp = await inspectFingerprint(page);
      console.log(JSON.stringify({ transport: kind, ...fp, secChUa }, null, 2));
    }
  }
  if (arg("fingerprint") === "true") {
    for (const c of contexts) await c.close().catch(() => {});
    await browser.close();
    return;
  }

  const outFile = path.resolve(`probe-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
  const records: Record<SearchTransportKind, TileLogRecord[]> = { api: [], page: [], impit: [] };
  const consecutive: Record<SearchTransportKind, number> = { api: 0, page: 0, impit: 0 };
  const stopped = new Set<SearchTransportKind>();
  // Estimated compressed size (what a proxy bills). Google serves gzip/brotli;
  // gzip-level-6 of the decoded body is a close, slightly pessimistic proxy.
  const gzipTotals: Record<SearchTransportKind, number> = { api: 0, page: 0, impit: 0 };

  console.log(
    `\n${cells.length} tiles · "${keyword}" @ ${lat},${lon} r=${radius}m · ${kinds.join(" vs ")} · delay ${delayMs}ms\n`
  );
  console.log("tile  transport  outcome        http   results  bytes     ~gzip    ms");

  for (let i = 0; i < cells.length; i++) {
    const active = kinds.filter((k) => !stopped.has(k));
    if (active.length === 0) {
      console.log("\nAll transports blocked — stopping early to protect your IP.");
      break;
    }
    const kind = active[i % active.length]!;
    const cell = cells[i]!;
    const res = await searchCell(transports.get(kind)!, {
      keyword,
      lat: cell.lat,
      lon: cell.lon,
      zoom,
      hl,
      maxRetries: 0,
      timeoutMs: 20000,
      measureGzip: true,
    });
    const a = res.attempts[0]!;
    const gz = a.gzipBytes ?? 0;
    gzipTotals[kind] += gz;
    const rec: TileLogRecord = {
      ts: new Date().toISOString(),
      jobId: "probe",
      keyword,
      tile: i + 1,
      phase: "base",
      depth: 0,
      lat: cell.lat,
      lon: cell.lon,
      zoom,
      transport: kind,
      outcome: res.outcome,
      results: res.entries.length,
      newResults: res.entries.length,
      attempts: res.attempts,
      failureSample: res.failureSample?.slice(0, 500),
    };
    records[kind].push(rec);
    fs.appendFileSync(outFile, JSON.stringify(rec) + "\n");
    console.log(
      `${String(i + 1).padStart(4)}  ${kind.padEnd(9)}  ${res.outcome.padEnd(13)}  ${String(a.status).padStart(4)}  ` +
        `${String(res.entries.length).padStart(7)}  ${String(a.bytes).padStart(7)}  ${String(gz).padStart(7)}  ${String(a.latencyMs).padStart(5)}` +
        (a.detail ? `  ${a.detail.slice(0, 60)}` : "")
    );

    if (BLOCK_OUTCOMES.has(res.outcome)) {
      if (++consecutive[kind] >= 3) {
        stopped.add(kind);
        console.log(`  → ${kind}: 3 blocks in a row, stopping this transport`);
      }
    } else {
      consecutive[kind] = 0;
    }
    await sleep(delayMs * (0.8 + Math.random() * 0.4));
  }

  console.log("\n── Summary ──────────────────────────────────────────────");
  for (const kind of kinds) {
    const s = summarizeTiles(records[kind], BLOCK_OUTCOMES);
    const results = records[kind].reduce((n, r) => n + r.results, 0);
    console.log(
      `${kind.padEnd(5)} tiles ${s.tiles}  outcomes ${JSON.stringify(s.byOutcome)}  ` +
        `first block at tile ${s.firstBlockAtTile ?? "never"}  results ${results}  ` +
        `avg ${s.avgLatencyMs}ms  ${(s.bytes / 1024).toFixed(0)} KB decoded, ` +
        `~${(gzipTotals[kind] / 1024).toFixed(0)} KB gzip-estimated (≈ proxy-billed bytes)`
    );
  }
  console.log(`\nPer-tile log: ${outFile}`);

  for (const c of contexts) await c.close().catch(() => {});
  await launched.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
