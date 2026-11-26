/**
 * ScraperEngine — orchestrates the full scraping pipeline:
 * search → place details → email extraction → CSV output.
 * Manages Playwright browser lifecycle, concurrency, timeout, and cancellation.
 */
import { chromium, Browser, BrowserContext, Page } from "patchright";
import { hasSystemChrome, launchBrowser, parseProxy, redactProxy, type LaunchedBrowser } from "./browser";
import fs from "fs";
import path from "path";
import { Entry, parseSearchResults, filterAndSortWithinRadius } from "./entry";
import { MAX_RESULTS_PER_SEARCH } from "./search-job";
import {
  apiTransport,
  BLOCK_OUTCOMES,
  pageTransport,
  searchCell,
  sleep,
  type CellOutcome,
  type SearchTransport,
  type SearchTransportKind,
} from "./cell-search";
import { TileLog } from "./tile-log";
import { IdentityPool } from "./identity";
import { fetchPlaceDetails } from "./place-job";
import { extractEmailsFromWebsite } from "./email-job";
import { scrapeWebsiteData } from "./website-scraper";
import { initCsvFile, appendEntryToCsv } from "./csv-writer";
import { checkProxies, pacedDelay, randomDelay, ProxyRotator } from "./proxy";
import { BoundedSet } from "./bounded-set";
import { cooldown, detectBlock } from "./resilience";
import type { SelectorTelemetry } from "./telemetry";
import type { ReviewDateFilter } from "./reviews";
import type { ReviewStore } from "../store/reviews";
import { DENSITY_PROBE_TILES, densityReplan, planBaseTiles, subdivideCell, type SearchCell } from "./grid";
import type { JobStore, JobRecord } from "../store/jobs";
import { moduleLogger } from "../logger";

const log = moduleLogger("engine");

type EmitFn = (channel: string, data?: unknown) => void;

interface RunningJob {
  abortController: AbortController;
}

/** Concurrency limit for parallel place-detail fetching. */
const PAGE_POOL_SIZE = 3;

/**
 * Cooldown after hitting a Google block page. Overridable via env so tests
 * and unusually aggressive rate-limiting environments can tune it.
 */
function blockCooldownMs(): number {
  const fromEnv = parseInt(process.env.GMAPS_BLOCK_COOLDOWN_MS || "", 10);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 60_000;
}

/**
 * Distinguish a fatal browser crash (Chromium died / target closed) from a
 * page-level error. Crashes trigger a relaunch; page errors just skip the
 * keyword.
 */
function isBrowserCrash(err: unknown, browser: Browser | null): boolean {
  if (browser && !browser.isConnected()) return true;
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err);
  return (
    name === "TargetClosedError" ||
    /target closed|browser has been closed|connection closed/i.test(msg)
  );
}

/**
 * Thrown when Google is refusing this identity outright (every recent tile was
 * a 429 / captcha / block page). Unlike other per-keyword errors it must
 * propagate and fail the job with a reason, rather than be swallowed and
 * reported as "completed, 0 results".
 */
export class BlockedError extends Error {
  constructor(public readonly reason: CellOutcome, message: string) {
    super(message);
    this.name = "BlockedError";
  }
}

function resolveTransport(fromJob: unknown): SearchTransportKind {
  const v = String(fromJob || process.env.GMAPS_SEARCH_TRANSPORT || "api").toLowerCase();
  return v === "page" ? "page" : "api";
}

export class ScraperEngine {
  private dataFolder: string;
  private emit: EmitFn;
  private jobStore: JobStore | null;
  private telemetry: SelectorTelemetry | null;
  private reviewStore: ReviewStore | null;
  private running = new Map<string, RunningJob>();

  constructor(
    dataFolder: string,
    emit: EmitFn,
    jobStore: JobStore | null = null,
    telemetry: SelectorTelemetry | null = null,
    reviewStore: ReviewStore | null = null
  ) {
    this.dataFolder = dataFolder;
    this.emit = emit;
    this.jobStore = jobStore;
    this.telemetry = telemetry;
    this.reviewStore = reviewStore;
  }

  /**
   * Run a scraping job. This is the main entry point called from IPC.
   * Runs asynchronously — does not block the caller.
   */
  async run(job: JobRecord): Promise<void> {
    const jobId = job.id;
    const data = job.data;
    const abortController = new AbortController();
    this.running.set(jobId, { abortController });

    const csvPath = path.join(this.dataFolder, `${jobId}.csv`);
    const tileLog = new TileLog(path.join(this.dataFolder, `${jobId}.tiles.jsonl`));
    const transportKind = resolveTransport(data.search_transport);
    let browser: Browser | null = null;
    let identities: IdentityPool | null = null;
    let failureReason: string | null = null;

    log.info(`Job ${jobId} starting: ${data.keywords?.length ?? 0} keywords`);

    try {
      this.emitStatus(jobId, "running");
      await initCsvFile(csvPath);

      // Parse coordinates
      const lat = parseFloat(data.lat) || 0;
      const lon = parseFloat(data.lon) || 0;
      const hasGeo = lat !== 0 || lon !== 0;

      // Health-check proxies
      let proxies: string[] = data.proxies || [];
      if (proxies.length > 0) {
        this.emit("proxy:health", { total: proxies.length, healthy: 0 });
        const checks = await checkProxies(proxies);
        proxies = checks.filter((c) => c.ok).map((c) => c.proxy);
        const reasons: Record<string, number> = {};
        for (const c of checks) if (!c.ok) reasons[c.reason ?? "unreachable"] = (reasons[c.reason ?? "unreachable"] ?? 0) + 1;
        this.emit("proxy:health", { jobId, total: checks.length, healthy: proxies.length, reasons });
        log.info(`Proxy health: ${proxies.length}/${checks.length} healthy`, reasons);

        if (proxies.length === 0) {
          const why = Object.entries(reasons).map(([r, n]) => `${n} ${r}`).join(", ");
          throw new Error(
            `All ${checks.length} proxies failed the health check (${why}). ` +
            `"auth" = wrong username/password, "blocked" = Google already flags that IP, ` +
            `"unreachable" = proxy down or wrong host/port. Fix them or clear the proxy list to scrape directly.`
          );
        }
      }

      // Launch the most authentic browser available (installed Chrome → full
      // Chromium → headless shell). The first healthy proxy is the browser-
      // level default; per-context rotation overrides it for each keyword.
      const launchProxy = proxies.length > 0 ? parseProxy(proxies[0]!) : undefined;
      let launched: LaunchedBrowser = await launchBrowser({ proxy: launchProxy });
      browser = launched.browser;
      log.info(`Browser: ${launched.flavor} · UA ${launched.userAgent}`);
      this.emit("scrape:browser", { jobId, flavor: launched.flavor, version: launched.browser.version() });
      const rotator = new ProxyRotator(proxies);
      // One persistent identity (context + cookies) per exit IP, reused across
      // keywords and restored across jobs.
      identities = new IdentityPool(path.join(this.dataFolder, "..", "identities"), data.lang || "en");

      const keywords: string[] = data.keywords || [];
      const hl = data.lang || "en";
      const zoom = data.zoom || 15;
      const radius = data.radius || 10000;
      const maxDepth = data.depth || 10;
      const extractEmail = data.email || false;
      const fastMode = data.fast_mode || false;
      const delaySec = data.delay || 0;
      const maxTimeSec = data.max_time || 600;
      const monitorReviews = data.monitor_reviews || false;
      const dateFilter: ReviewDateFilter | undefined =
        data.reviews_after || data.reviews_before
          ? { after: data.reviews_after, before: data.reviews_before }
          : undefined;

      const deadline = Date.now() + maxTimeSec * 1000;
      const seen = new BoundedSet(500_000);
      let totalEntries = 0;

      for (let ki = 0; ki < keywords.length; ki++) {
        if (abortController.signal.aborted) break;
        if (Date.now() > deadline) break;

        const keyword = keywords[ki]!;

        // Pacing between searches
        if (delaySec > 0 && ki > 0) {
          const minDelay = Math.max(1, delaySec / 2);
          await pacedDelay(minDelay, delaySec);
        }

        this.emit("scrape:progress", {
          jobId,
          keyword,
          keywordIndex: ki + 1,
          totalKeywords: keywords.length,
          entriesFound: totalEntries,
        });

        try {
          // Rotate proxy per context so each keyword exits from a different IP.
          // The UA is NOT rotated: it is the browser's own UA, so it agrees
          // with the client hints and engine features Google can observe.
          const contextProxy = rotator.next();
          if (contextProxy) log.info(`Keyword "${keyword}" via proxy ${redactProxy(contextProxy)}`);
          const context = await identities.get(launched, contextProxy);

          const page = await context.newPage();

          let entries: Entry[];

          if (hasGeo) {
            // Grid search: fan out many pb-endpoint searches across the
            // radius. This is the only way to beat Google's per-search result
            // cap and extract everything in the area (not just the first 20).
            entries = await this.runGridSearch(page, keyword, {
              lat, lon, zoom, radius, hl, jobId, deadline, abortController,
              transportKind, tileLog,
            });
          } else {
            entries = await this.runNormalSearch(page, keyword, {
              lat, lon, zoom, radius, hl, maxDepth, hasGeo, jobId,
            });
          }

          // Deduplicate with bounded LRU set. Prefer the stable Google dataId
          // (unique per place); fall back to link, then title+coords.
          const newEntries = entries.filter((e) => {
            const key = e.dataId || e.link || e.title + e.latitude + e.longitude;
            return seen.add(key);
          });

          log.info(`Keyword "${keyword}": ${entries.length} found, ${newEntries.length} new`);

          // Process entries in parallel batches (page pool)
          totalEntries += await this.processEntriesParallel(
            context, newEntries, csvPath, jobId,
            { extractEmail, fastMode, deadline, abortController, monitorReviews, dateFilter }
          );

          await page.close().catch(() => {});
          await identities.save();
        } catch (err) {
          // A hard block applies to the whole identity, not just this keyword:
          // fail the job with a reason instead of moving on and reporting
          // "completed" with 0 results.
          if (err instanceof BlockedError) throw err;
          log.warn(`Keyword "${keyword}" failed:`, err);

          // Browser crash recovery: if Chromium itself died (OOM, sandbox
          // kill, TargetClosedError), relaunch with the same options and
          // continue with the remaining keywords instead of losing the job.
          // The loop index (ki) is the processed cursor — everything after it
          // still runs against the fresh browser.
          if (!abortController.signal.aborted && isBrowserCrash(err, browser)) {
            log.warn(`Browser crash on keyword "${keyword}" — relaunching (resuming at keyword ${ki + 1}/${keywords.length})`);
            this.emit("scrape:blocked", { jobId, keyword, reason: "browser-crash" });
            await browser.close().catch(() => {});
            identities.reset();
            launched = await launchBrowser({ proxy: launchProxy });
            browser = launched.browser;
          }
        }
      }

      // Distinguish user-cancelled jobs from natural completion.
      if (abortController.signal.aborted) {
        log.info(`Job ${jobId} cancelled: ${totalEntries} entries collected before cancel`);
        this.emitStatus(jobId, "cancelled");
        this.emit("job:cancelled", jobId);
      } else {
        log.info(`Job ${jobId} completed: ${totalEntries} entries`);
        this.emitStatus(jobId, "completed");
        this.emit("job:completed", jobId);
      }
    } catch (err: unknown) {
      let message = err instanceof Error ? err.message : "Scraping failed";
      if (err instanceof BlockedError) {
        failureReason = err.reason === "rate_limited" ? "rate-limited" : err.reason === "html" ? "html-block" : "captcha";
      } else if (message.includes("Executable doesn't exist")) {
        message =
          "Playwright browsers are not installed. Open Settings → Playwright Browsers and click Install Now, then try again.";
        failureReason = "browser-missing";
      } else if (isBrowserCrash(err, browser)) {
        failureReason = "browser-crash";
      } else if (message.toLowerCase().includes("blocked all requests") || message.toLowerCase().includes("0 results")) {
        failureReason = "all-empty";
      } else if (message.toLowerCase().includes("block") || message.toLowerCase().includes("captcha")) {
        failureReason = "captcha";
      }
      if (!abortController.signal.aborted) {
        log.error(`Job ${jobId} failed:`, message);
        if (failureReason && this.jobStore) {
          this.jobStore.updateData(jobId, { failure_reason: failureReason });
        }
        this.emitStatus(jobId, "failed");
        this.emit("scrape:error", message);
      }
    } finally {
      await tileLog.flush();
      await identities?.saveAndCloseAll();
      if (browser) {
        await browser.close().catch(() => {});
      }
      this.running.delete(jobId);
    }
  }

  /**
   * Process entries in parallel using a pool of browser pages.
   * Returns the number of successfully written entries.
   */
  private async processEntriesParallel(
    context: BrowserContext,
    entries: Entry[],
    csvPath: string,
    jobId: string,
    opts: {
      extractEmail: boolean;
      fastMode: boolean;
      deadline: number;
      abortController: AbortController;
      monitorReviews: boolean;
      dateFilter?: ReviewDateFilter;
    }
  ): Promise<number> {
    let written = 0;
    const { extractEmail, fastMode, deadline, abortController, monitorReviews, dateFilter } = opts;

    // Process in batches of PAGE_POOL_SIZE
    for (let i = 0; i < entries.length; i += PAGE_POOL_SIZE) {
      if (abortController.signal.aborted) break;

      const batch = entries.slice(i, i + PAGE_POOL_SIZE);
      const results = await Promise.allSettled(
        batch.map(async (entry) => {
          // Fetch place details if we have a link. Skip once past the deadline
          // so we still honour max_time, but ALWAYS write the entry afterwards:
          // the search-level data we already collected must never be discarded
          // just because collection ran long.
          // In fast_mode we skip enrichment entirely for maximum throughput.
          if (!fastMode && entry.link && Date.now() <= deadline) {
            const placePage = await context.newPage();
            try {
              const result = await fetchPlaceDetails(placePage, entry.link, "en", {
                extractEmail: false,
                extractReviews: monitorReviews,
                dateFilter,
              });
              Object.assign(entry, result.entry, {
                userReviewsExtended: result.entry.userReviewsExtended,
              });
            } catch {
              // Place details failed — keep search-level data
            } finally {
              await placePage.close().catch(() => {});
            }

            // Review monitoring: persist this place's reviews so changes
            // across runs (new / edited / unchanged) can be tracked.
            if (monitorReviews && this.reviewStore && entry.userReviewsExtended.length > 0) {
              try {
                const placeRef = entry.cid || entry.placeId || entry.dataId || entry.link;
                const counts = this.reviewStore.upsertBatch(
                  placeRef, jobId, entry.userReviewsExtended
                );
                this.emit("reviews:synced", {
                  jobId,
                  placeRef,
                  title: entry.title,
                  ...counts,
                });
              } catch (err) {
                log.warn("Review monitoring upsert failed:", err);
              }
            }
          }

          // Website enrichment: always scrape the lead's website for emails,
          // phones, socials, description, and people.  In fast mode we only
          // visit the homepage (skipSubpages) to keep throughput high.
          if (!fastMode && entry.webSite && Date.now() <= deadline) {
            const sitePage = await context.newPage();
            try {
              const siteData = await scrapeWebsiteData(sitePage, entry.webSite);
              entry.emails = siteData.emails;
              entry.websitePhones = siteData.phones;
              entry.socials = siteData.socials;
              entry.websiteDescription = siteData.description;
              entry.people = siteData.people;
              entry.phoneType = siteData.phoneType;
            } catch {
              entry.emails = [];
            } finally {
              await sitePage.close().catch(() => {});
            }

            // Fallback: if the browser scrape found no emails, try the fast
            // HTTP-only extractor as a second chance (different code path).
            if (entry.emails.length === 0) {
              try {
                entry.emails = await extractEmailsFromWebsite(entry.webSite);
              } catch {
                entry.emails = [];
              }
            }
          } else if (fastMode && entry.webSite && Date.now() <= deadline) {
            // Fast mode: homepage only — grab emails/phones without crawling
            // contact or people subpages for maximum throughput.
            const sitePage = await context.newPage();
            try {
              const siteData = await scrapeWebsiteData(sitePage, entry.webSite, { skipSubpages: true });
              entry.emails = siteData.emails;
              entry.websitePhones = siteData.phones;
              entry.socials = siteData.socials;
              entry.websiteDescription = siteData.description;
            } catch {
              entry.emails = [];
            } finally {
              await sitePage.close().catch(() => {});
            }
          }

          // Write to CSV (async)
          await appendEntryToCsv(csvPath, entry);
          return entry;
        })
      );

      // Count successes and emit progress
      for (const result of results) {
        if (result.status === "fulfilled") {
          written++;
          this.emit("scrape:entry", {
            jobId,
            title: result.value.title,
            count: written,
          });
        }
      }
    }

    return written;
  }

  /**
   * Whether the Chromium executable Playwright needs is present on disk.
   * Used to fail fast with a clear, actionable message instead of creating a
   * job that is guaranteed to crash on browser launch.
   *
   * When packaged we bundle the headless-shell and point Playwright at it via
   * PLAYWRIGHT_BROWSERS_PATH (see playwright-env.ts), so we verify that bundle
   * is present. Otherwise (dev, or a user who installed browsers manually) we
   * fall back to asking Playwright for its executable.
   */
  isBrowserReady(): boolean {
    if (hasSystemChrome()) return true;
    try {
      const bundledPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
      if (bundledPath && fs.existsSync(bundledPath)) {
        // Headless launches use the chromium-headless-shell build; confirm a
        // fully-installed one is present in the bundled folder.
        return fs.readdirSync(bundledPath).some((dir) => {
          return (
            (dir.startsWith("chromium_headless_shell-") || dir.startsWith("chromium-")) &&
            fs.existsSync(path.join(bundledPath, dir, "INSTALLATION_COMPLETE"))
          );
        });
      }
      const execPath = chromium.executablePath();
      return !!execPath && fs.existsSync(execPath);
    } catch {
      return false;
    }
  }

  /**
   * Cancel a running job by ID.
   */
  cancel(jobId: string): void {
    const running = this.running.get(jobId);
    if (running) {
      running.abortController.abort();
      this.running.delete(jobId);
    }
  }

  // ─── Search strategies ──────────────────────────────────────────────────────

  /**
   * Adaptive grid search: the only way to pull a large number of leads out of
   * Google Maps.
   *
   * A single Google search is capped, so we split the target circle into a
   * grid of overlapping cells, run one search per cell, then merge and dedupe.
   *
   * Phases:
   *   1. Breadth — every base cell once, centre-outwards, circle-clipped.
   *   2. Retry   — cells that failed (block / network / consent) get one more
   *                try at the end instead of silently becoming coverage holes.
   *   3. Refine  — saturated cells are split into 4 higher-zoom sub-cells,
   *                recursively, bounded by depth, budget and deadline.
   *
   * Every tile emits `scrape:tile` (scanning → outcome) and is appended to
   * `<jobId>.tiles.jsonl` with status, bytes, latency and attempts.
   */
  private async runGridSearch(
    page: Page,
    keyword: string,
    params: {
      lat: number; lon: number; zoom: number; radius: number; hl: string;
      jobId: string; deadline: number; abortController: AbortController;
      transportKind: SearchTransportKind; tileLog: TileLog;
    }
  ): Promise<Entry[]> {
    const MAX_SEARCHES = 3000;
    const MAX_REFINE_DEPTH = 3;
    const MIN_CELL_KM = 0.2;
    const EARLY_BLOCK_WINDOW = 5;        // first N tiles all blocked → stop
    const MAX_CONSECUTIVE_BLOCKS = 8;    // N blocked tiles in a row → stop
    const signal = params.abortController.signal;

    // Density-adaptive base zoom: if the first DENSITY_PROBE centre tiles all
    // hit the result cap, the area is too dense for this zoom (the probe saw
    // every z16 tile in central Dubai saturate). Re-plan one zoom level finer
    // instead of quadtree-splitting nearly every tile later.
    let zoomBump = 0;
    let plan = planBaseTiles(params.lat, params.lon, params.radius, params.zoom);
    let gridZoom = plan.gridZoom;
    let cellSize = plan.cellSizeKm;
    let baseCells = plan.cells;

    const transport: SearchTransport =
      params.transportKind === "page"
        ? pageTransport(page, params.hl)
        : apiTransport(page.context().request, page, params.hl);
    await transport.warmUp().catch((err) => log.warn("Warm-up failed:", err));

    log.info(
      `Adaptive grid search "${keyword}": ${baseCells.length} cells ` +
      `(cellSize ${cellSize.toFixed(2)}km, radius ${params.radius}m, gridZoom ${gridZoom}, transport ${transport.kind})`
    );
    const emitPlan = (replan: boolean): void => {
      this.emit("scrape:grid", {
        jobId: params.jobId,
        keyword,
        replan,
        gridZoom,
        totalCells: baseCells.length,
        cellSizeKm: cellSize,
        transport: transport.kind,
        cells: baseCells.map((c, i) => ({ tile: i + 1, lat: c.lat, lon: c.lon, zoom: gridZoom, sizeKm: cellSize })),
      });
    };
    emitPlan(false);

    const all: Entry[] = [];
    const seenHere = new Set<string>();
    let searches = 0;
    let tileSeq = 0;
    let consecutiveBlocks = 0;
    let blocksInWindow = 0;
    let slowdown = 0; // grows with block outcomes, decays with clean ones
    let hotCells: SearchCell[] = [];
    let failedCells: SearchCell[] = [];
    let probeSaturated = 0;

    const shouldStop = (): boolean =>
      signal.aborted || Date.now() > params.deadline || searches >= MAX_SEARCHES;

    const pace = (): Promise<void> =>
      sleep(randomDelay(300 + slowdown * 300, 800 + slowdown * 600), signal);

    const scan = async (
      cell: SearchCell,
      phase: "base" | "refine" | "retry",
      depth: number
    ): Promise<{ outcome: CellOutcome; results: number }> => {
      const tile = ++tileSeq;
      this.emit("scrape:tile", {
        jobId: params.jobId, keyword, tile, phase, depth,
        lat: cell.lat, lon: cell.lon, zoom: cell.zoom, sizeKm: cell.sizeKm,
        status: "scanning",
      });

      const res = await searchCell(transport, {
        keyword, lat: cell.lat, lon: cell.lon, zoom: cell.zoom, hl: params.hl,
        signal,
        blockCooldownMs: blockCooldownMs(),
        onWait: (ms, reason) =>
          this.emit("scrape:blocked", { jobId: params.jobId, keyword, tile, reason, waitMs: ms }),
      });
      searches++;

      const inCircle = filterAndSortWithinRadius(res.entries, params.lat, params.lon, params.radius);
      let newResults = 0;
      for (const e of inCircle) {
        const key = e.dataId || e.link || e.title + e.latitude + e.longitude;
        if (!seenHere.has(key)) {
          seenHere.add(key);
          all.push(e);
          newResults++;
        }
      }

      if (BLOCK_OUTCOMES.has(res.outcome)) {
        consecutiveBlocks++;
        slowdown = Math.min(slowdown + 1, 10);
      } else if (res.outcome === "ok" || res.outcome === "empty") {
        consecutiveBlocks = 0;
        slowdown = Math.max(0, slowdown - 0.25);
      }

      params.tileLog.append({
        ts: new Date().toISOString(), jobId: params.jobId, keyword, tile, phase, depth,
        lat: cell.lat, lon: cell.lon, zoom: cell.zoom, transport: transport.kind,
        outcome: res.outcome, results: res.entries.length, newResults,
        attempts: res.attempts, failureSample: res.failureSample?.slice(0, 500),
      });
      const lastAttempt = res.attempts[res.attempts.length - 1];
      this.emit("scrape:tile", {
        jobId: params.jobId, keyword, tile, phase, depth,
        lat: cell.lat, lon: cell.lon, zoom: cell.zoom, sizeKm: cell.sizeKm,
        status: res.outcome,
        results: res.entries.length,
        newResults,
        attempts: res.attempts.length,
        httpStatus: lastAttempt?.status ?? 0,
        detail: lastAttempt?.detail,
        saturated: res.entries.length >= MAX_RESULTS_PER_SEARCH,
      });
      this.emit("scrape:progress", {
        jobId: params.jobId, keyword,
        cellsDone: searches, totalCells: baseCells.length,
        entriesFound: all.length,
      });
      log.info(
        `[${phase}] tile ${tile} z${cell.zoom}: ${res.outcome} ` +
        `${res.entries.length} results (${newResults} new), ${res.attempts.length} attempt(s)`
      );

      if (consecutiveBlocks >= MAX_CONSECUTIVE_BLOCKS) {
        throw new BlockedError(
          res.outcome,
          `Google is blocking this connection: ${consecutiveBlocks} tiles in a row returned ${res.outcome}. ` +
          `Wait at least an hour or use proxies.`
        );
      }
      return { outcome: res.outcome, results: res.entries.length };
    };

    // ── Phase 1: breadth ────────────────────────────────────────────────
    for (let ci = 0; ci < baseCells.length; ci++) {
      if (shouldStop()) break;
      const c = baseCells[ci]!;
      const cell: SearchCell = { lat: c.lat, lon: c.lon, zoom: gridZoom, sizeKm: cellSize };
      const { outcome, results } = await scan(cell, "base", 0);

      if (ci < EARLY_BLOCK_WINDOW && BLOCK_OUTCOMES.has(outcome)) blocksInWindow++;
      if (ci + 1 === EARLY_BLOCK_WINDOW && blocksInWindow === EARLY_BLOCK_WINDOW) {
        this.emit("scrape:blocked", { jobId: params.jobId, keyword, reason: outcome, cellsChecked: ci + 1 });
        throw new BlockedError(
          outcome,
          `Google blocked the first ${EARLY_BLOCK_WINDOW} searches (${outcome}). Wait at least an hour or use proxies.`
        );
      }

      if (outcome === "ok" && results >= MAX_RESULTS_PER_SEARCH) {
        hotCells.push(cell);
        if (ci < DENSITY_PROBE_TILES) probeSaturated++;
      } else if (outcome !== "ok" && outcome !== "empty" && outcome !== "cancelled") {
        failedCells.push(cell);
      }

      if (ci + 1 === DENSITY_PROBE_TILES) {
        const finer = densityReplan(plan, params.lat, params.lon, params.radius, params.zoom, zoomBump, probeSaturated);
        if (finer) {
          zoomBump++;
          log.info(
            `Dense area: first ${DENSITY_PROBE_TILES} tiles saturated at z${gridZoom}; ` +
            `re-planning at z${finer.gridZoom} (${baseCells.length} → ${finer.cells.length} tiles)`
          );
          plan = finer;
          gridZoom = plan.gridZoom;
          cellSize = plan.cellSizeKm;
          baseCells = plan.cells;
          // The coarse probe tiles are re-covered by the finer plan.
          hotCells = [];
          failedCells = [];
          probeSaturated = 0;
          blocksInWindow = 0;
          tileSeq = 0;
          emitPlan(true);
          ci = -1; // restart the breadth pass on the new plan
          await pace();
          continue;
        }
      }
      if (ci < baseCells.length - 1) await pace();
    }

    // ── Phase 2: retry failed cells once ────────────────────────────────
    if (failedCells.length > 0 && !shouldStop()) {
      log.info(`Retrying ${failedCells.length} failed cell(s)...`);
      for (const cell of failedCells) {
        if (shouldStop()) break;
        await pace();
        await scan(cell, "retry", 0);
      }
    }

    // ── Phase 3: refine saturated cells ─────────────────────────────────
    if (hotCells.length > 0 && !shouldStop()) {
      log.info(`Refining ${hotCells.length} saturated cell(s) via subdivision...`);
      const stack: Array<{ cell: SearchCell; depth: number }> = hotCells.map((cell) => ({ cell, depth: 0 }));
      while (stack.length > 0 && !shouldStop()) {
        const { cell, depth } = stack.pop()!;
        for (const sub of subdivideCell(cell)) {
          if (shouldStop()) break;
          if (sub.sizeKm < MIN_CELL_KM || depth + 1 > MAX_REFINE_DEPTH) continue;
          await pace();
          const { outcome, results } = await scan(sub, "refine", depth + 1);
          if (
            outcome === "ok" &&
            results >= MAX_RESULTS_PER_SEARCH &&
            depth + 1 < MAX_REFINE_DEPTH &&
            sub.sizeKm / 2 >= MIN_CELL_KM
          ) {
            stack.push({ cell: sub, depth: depth + 1 });
          }
        }
      }
    }

    log.info(
      `Adaptive grid search "${keyword}" done: ${all.length} unique entries from ` +
      `${searches} searches (${hotCells.length} saturated, ${failedCells.length} retried)`
    );
    return all;
  }

  /**
   * Normal mode: navigate to Google Maps, search, scroll to load results,
   * and extract place URLs from the DOM.
   */
  private async runNormalSearch(
    page: Page,
    keyword: string,
    params: {
      lat: number; lon: number; zoom: number; radius: number;
      hl: string; maxDepth: number; hasGeo: boolean; jobId: string;
    }
  ): Promise<Entry[]> {
    // Build the Google Maps search URL
    let mapUrl: string;
    if (params.hasGeo) {
      const encoded = encodeURIComponent(keyword);
      mapUrl = `https://www.google.com/maps/search/${encoded}/@${params.lat},${params.lon},${params.zoom}z?hl=${params.hl}`;
    } else {
      const encoded = encodeURIComponent(keyword);
      mapUrl = `https://www.google.com/maps/search/${encoded}?hl=${params.hl}`;
    }

    await page.goto(mapUrl, { waitUntil: "domcontentloaded", timeout: 30000 });

    // Dismiss cookie consent
    await this.dismissCookies(page);

    // Block detection: if Google redirected us to a CAPTCHA / sorry page,
    // cool down, then retry the navigation once before giving up on this
    // keyword (the job itself keeps going with the next keyword).
    if ((await detectBlock(page)) === "captcha") {
      this.emit("scrape:blocked", { jobId: params.jobId, keyword, reason: "captcha" });
      await cooldown(blockCooldownMs());
      await page.goto(mapUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      await this.dismissCookies(page);
      if ((await detectBlock(page)) === "captcha") {
        log.warn(`Still blocked after cooldown for "${keyword}" — skipping keyword`);
        return [];
      }
    }

    // Check if redirected to a single place
    await page.waitForTimeout(3000);
    const currentUrl = page.url();
    if (currentUrl.includes("/maps/place/")) {
      // Single result — will be handled as a place job
      return [{ link: currentUrl } as Entry];
    }

    // Wait for results feed
    try {
      await page.waitForSelector("div[role='feed']", { timeout: 10000 });
    } catch {
      // No feed — might be a single place or no results
      this.telemetry?.record("div[role='feed']", false);
      if (page.url().includes("/maps/place/")) {
        return [{ link: page.url() } as Entry];
      }
      return [];
    }
    this.telemetry?.record("div[role='feed']", true);

    // Scroll to load more results
    await this.scrollForResults(page, params.maxDepth);

    // Extract place links from the DOM
    const links = await page.evaluate(() => {
      const anchors = document.querySelectorAll("div[role='feed'] div[jsaction] > a");
      const hrefs: string[] = [];
      anchors.forEach((a) => {
        const href = a.getAttribute("href");
        if (href && href.includes("/maps/place/")) {
          hrefs.push(href);
        }
      });
      return hrefs;
    });
    this.telemetry?.record("div[role='feed'] div[jsaction] > a", links.length > 0);

    // Convert links to minimal entries
    const typedLinks: string[] = links;
    return typedLinks.map((link) => ({ link } as Entry));
  }

  // ─── Helpers ────────────────────────────────────────────────────────────────

  private async scrollForResults(page: Page, maxDepth: number): Promise<void> {
    let previousHeight = 0;

    for (let i = 0; i < maxDepth; i++) {
      const scrollHeight = await page.evaluate(() => {
        const el = document.querySelector("div[role='feed']");
        if (!el) return 0;
        el.scrollTop = el.scrollHeight;
        return el.scrollHeight;
      });

      if (scrollHeight === previousHeight) break;
      previousHeight = scrollHeight;

      // Wait for new content to load
      await page.waitForTimeout(Math.min(500 + i * 200, 2000));

      // Check for "end of list" marker
      const endOfList = await page.evaluate(() => {
        const el = document.querySelector("span.HlvSq");
        return !!el;
      });
      if (endOfList) break;
    }
  }

  private async dismissCookies(page: Page): Promise<void> {
    try {
      await page.evaluate(() => {
        // Try consent form buttons
        const consentForm = document.querySelector('form[action*="consent.google"]');
        if (consentForm) {
          const btn = consentForm.querySelector("button, input[type='submit']");
          if (btn) (btn as HTMLElement).click();
          return;
        }
        // Try reject/decline buttons across common languages so EU consent
        // walls don't hide the results feed regardless of the page locale.
        const rejectTexts = [
          "reject", "decline", // en
          "ablehnen",          // de
          "refuser",           // fr
          "rifiuta",           // it
          "weigeren",          // nl
          "recusar",           // pt
          "odrzuć",            // pl
          "rechazar",          // es
        ];
        const buttons = document.querySelectorAll("button, input[type='submit']");
        for (const btn of buttons) {
          const text = ((btn as HTMLElement).textContent || (btn as HTMLInputElement).value || "").toLowerCase();
          if (rejectTexts.some((t) => text.includes(t))) {
            (btn as HTMLElement).click();
            return;
          }
        }
      });
    } catch {
      /* no cookie banner */
    }
  }

  private emitStatus(jobId: string, status: string): void {
    // Persist to the job store so the status survives restarts and is
    // returned by polling, then notify the renderer for instant updates.
    this.jobStore?.updateStatus(jobId, status);
    this.emit("job:status", { id: jobId, status });
  }
}
