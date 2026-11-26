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
 */
import fs from "fs";
import path from "path";
import { chromium, type BrowserContext } from "playwright";
import {
  apiTransport,
  BLOCK_OUTCOMES,
  pageTransport,
  searchCell,
  sleep,
  type SearchTransport,
  type SearchTransportKind,
} from "./scraper/cell-search";
import { boundingBoxFromCenter, cellSizeKmForZoom, clipAndOrderCells, generateCellsCapped } from "./scraper/grid";
import { USER_AGENTS } from "./scraper/resilience-data";
import { summarizeTiles, type TileLogRecord } from "./scraper/tile-log";

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : "true";
}

function parseProxy(raw: string | undefined) {
  if (!raw) return undefined;
  const u = new URL(raw);
  return {
    server: `${u.protocol}//${u.hostname}${u.port ? ":" + u.port : ""}`,
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
  };
}

async function main(): Promise<void> {
  const keyword = arg("keyword");
  const lat = Number(arg("lat"));
  const lon = Number(arg("lon"));
  if (!keyword || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    console.error('Usage: npm run probe -- --keyword "dentist" --lat 25.08 --lon 55.14 [--radius 2000] [--tiles 20] [--transport both|api|page] [--delay 1500] [--proxy URL] [--headed]');
    process.exit(2);
  }
  const radius = Number(arg("radius", "2000"));
  const maxTiles = Number(arg("tiles", "20"));
  const delayMs = Number(arg("delay", "1500"));
  const hl = arg("hl", "en")!;
  const which = (arg("transport", "both") as "both" | SearchTransportKind);
  const kinds: SearchTransportKind[] = which === "both" ? ["api", "page"] : [which];
  const zoom = 16;

  const cellSize = cellSizeKmForZoom(lat, zoom);
  const cells = clipAndOrderCells(
    generateCellsCapped(boundingBoxFromCenter(lat, lon, radius), cellSize, 2000),
    lat, lon, radius, cellSize
  ).slice(0, maxTiles);

  // One UA for the whole probe so the only variable is the transport.
  const ua = USER_AGENTS.find((u) => u.includes("Macintosh") && u.includes("Chrome/")) ?? USER_AGENTS[0]!;
  const browser = await chromium.launch({
    headless: arg("headed") !== "true",
    args: ["--disable-blink-features=AutomationControlled"],
    proxy: parseProxy(arg("proxy")),
  });

  const contexts: BrowserContext[] = [];
  const transports = new Map<SearchTransportKind, SearchTransport>();
  for (const kind of kinds) {
    const ctx = await browser.newContext({ userAgent: ua, locale: hl, viewport: { width: 1440, height: 900 } });
    contexts.push(ctx);
    const page = await ctx.newPage();
    const t = kind === "page" ? pageTransport(page, hl) : apiTransport(ctx.request, page, hl);
    process.stdout.write(`warming ${kind}… `);
    await t.warmUp().then(() => console.log("ok"), (e) => console.log(`failed: ${e instanceof Error ? e.message : e}`));
    transports.set(kind, t);
  }

  const outFile = path.resolve(`probe-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
  const records: Record<SearchTransportKind, TileLogRecord[]> = { api: [], page: [] };
  const consecutive: Record<SearchTransportKind, number> = { api: 0, page: 0 };
  const stopped = new Set<SearchTransportKind>();

  console.log(`\n${cells.length} tiles · "${keyword}" @ ${lat},${lon} r=${radius}m · ${kinds.join(" vs ")} · delay ${delayMs}ms\n`);
  console.log("tile  transport  outcome        http   results  bytes     ms");

  for (let i = 0; i < cells.length; i++) {
    const active = kinds.filter((k) => !stopped.has(k));
    if (active.length === 0) {
      console.log("\nAll transports blocked — stopping early to protect your IP.");
      break;
    }
    const kind = active[i % active.length]!;
    const cell = cells[i]!;
    const res = await searchCell(transports.get(kind)!, {
      keyword, lat: cell.lat, lon: cell.lon, zoom, hl, maxRetries: 0, timeoutMs: 20000,
    });
    const a = res.attempts[0]!;
    const rec: TileLogRecord = {
      ts: new Date().toISOString(), jobId: "probe", keyword, tile: i + 1, phase: "base", depth: 0,
      lat: cell.lat, lon: cell.lon, zoom, transport: kind, outcome: res.outcome,
      results: res.entries.length, newResults: res.entries.length, attempts: res.attempts,
      failureSample: res.failureSample?.slice(0, 500),
    };
    records[kind].push(rec);
    fs.appendFileSync(outFile, JSON.stringify(rec) + "\n");
    console.log(
      `${String(i + 1).padStart(4)}  ${kind.padEnd(9)}  ${res.outcome.padEnd(13)}  ${String(a.status).padStart(4)}  ` +
      `${String(res.entries.length).padStart(7)}  ${String(a.bytes).padStart(7)}  ${String(a.latencyMs).padStart(5)}` +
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
      `avg ${s.avgLatencyMs}ms  ${(s.bytes / 1024).toFixed(0)} KB`
    );
  }
  console.log(`\nPer-tile log: ${outFile}`);

  for (const c of contexts) await c.close().catch(() => {});
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
