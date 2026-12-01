/**
 * ScraperEngine — orchestrates a job:
 *
 *   keywords ─► GridScanner (tile by tile, checkpointed) ─► new places
 *            ─► LeadPipeline workers (place page if needed → website
 *               enrichment, HTTP first) ─► ScanStore + live CSV + UI events
 *
 * Every state change is persisted in ScanStore, so jobs can be paused,
 * resumed after a crash/restart, or auto-resumed after a Google block.
 */
import fs from "fs";
import path from "path";
import { chromium, type Browser, type BrowserContext, type Page } from "patchright";
import { BrowserLaunchError, hasSystemChrome, parseProxy, redactProxy } from "./browser";
import {
  abortable,
  apiTransport,
  httpSessionTransport,
  pageTransport,
  type CellOutcome,
  type SearchTransport,
  type SearchTransportKind,
} from "./cell-search";
import { appendEntryToCsv, initCsvFile } from "./csv-writer";
import type { Entry } from "./entry";
import { BlockedError, GridScanner } from "./grid-scan";
import { enrichWebsiteHttp } from "./http-enrich";
import { IdentityPool } from "./identity";
import { LeadPipeline, Semaphore, type PipelineStats } from "./pipeline";
import { fetchPlaceDetails } from "./place-job";
import { checkProxies, pacedDelay, ProxyRotator } from "./proxy";
import { cooldown, detectBlock } from "./resilience";
import type { ReviewDateFilter } from "./reviews";
import { SlotQueue } from "./slot-queue";
import type { SelectorTelemetry } from "./telemetry";
import { TileLog } from "./tile-log";
import { scrapeWebsiteData, type WebsiteData } from "./website-scraper";
import { moduleLogger } from "../logger";
import { patchrightChrome } from "../plugins/browser-engines";
import { resolveBrowserEngine, resolveHttpClient } from "../plugins/registry";
import type { PluginSettings } from "../plugins/settings";
import type { BrowserEnginePlugin, EngineBrowser, HttpSession } from "../plugins/types";
import type { JobRecord, JobStore } from "../store/jobs";
import type { ReviewStore } from "../store/reviews";
import { placeKey, type ScanStore } from "../store/scan-store";

export { BlockedError } from "./grid-scan";

const log = moduleLogger("engine");

type EmitFn = (channel: string, data?: unknown) => void;

/** Why a running job was stopped by the user. */
type StopReason = "pause" | "cancel";

interface RunningJob {
  abortController: AbortController;
  stopReason?: StopReason;
}

/** HTTP enrichment is cheap: many sites in parallel. */
const ENRICH_CONCURRENCY = 8;
/** Browser pages are heavy: cap them separately. */
const BROWSER_CONCURRENCY = 2;

/** How long to wait before auto-resuming a job that Google blocked. */
export function autoResumeDelayMs(reason: CellOutcome): number {
  const fromEnv = parseInt(process.env.GMAPS_AUTO_RESUME_MS || "", 10);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  // CAPTCHA / block pages: community advice is to back off at least an hour.
  return reason === "rate_limited" ? 20 * 60_000 : 60 * 60_000;
}

function blockCooldownMs(): number {
  const fromEnv = parseInt(process.env.GMAPS_BLOCK_COOLDOWN_MS || "", 10);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : 60_000;
}

function isBrowserCrash(err: unknown, browser: Browser | null): boolean {
  if (browser && !browser.isConnected()) return true;
  const name = err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err);
  return (
    name === "TargetClosedError" ||
    /target closed|browser has been closed|connection closed/i.test(msg)
  );
}

function resolveTransport(
  fromJob: string | undefined,
  fromSettings: string | undefined
): SearchTransportKind {
  const v = (fromJob || process.env.GMAPS_SEARCH_TRANSPORT || fromSettings || "api").toLowerCase();
  return v === "page" ? "page" : v === "impit" ? "impit" : "api";
}

/**
 * The browser used to render JavaScript-only business websites. When it is a
 * different engine from the Google one (e.g. Camoufox), it is launched
 * lazily on first need, once per job, and falls back to the Google browser if
 * it can't start or a page fails.
 */
class EnrichRenderer {
  private launching: Promise<EngineBrowser | null> | null = null;
  private failedReason: string | null = null;

  constructor(
    private readonly engine: BrowserEnginePlugin | null,
    private readonly onLog: (level: "info" | "warn", text: string) => void
  ) {}

  get separate(): boolean {
    return !!this.engine && !this.failedReason;
  }

  private get(): Promise<EngineBrowser | null> {
    if (!this.engine || this.failedReason) return Promise.resolve(null);
    this.launching ??= this.engine.launch({ headless: true }).then(
      (b) => {
        this.onLog("info", `JavaScript sites render in ${b.flavor}`);
        return b;
      },
      (err: unknown) => {
        this.failedReason = err instanceof Error ? err.message : String(err);
        this.onLog(
          "warn",
          `${this.engine!.meta.name} could not start (${this.failedReason.split("\n")[0]}); using Chrome for JavaScript sites`
        );
        return null;
      }
    );
    return this.launching;
  }

  /** Render with the separate engine; null means "use the Google browser". */
  async render(url: string): Promise<WebsiteData | null> {
    const b = await this.get();
    if (!b) return null;
    const ctx = await b.browser.newContext();
    try {
      const page = await ctx.newPage();
      return await scrapeWebsiteData(page, url);
    } catch {
      return null;
    } finally {
      await ctx.close().catch(() => {});
    }
  }

  async close(): Promise<void> {
    const b = await this.launching?.catch(() => null);
    await b?.close().catch(() => {});
  }
}

interface LeadItem {
  keyword: string;
  entry: Entry;
  /** Identity (context) the place was found with — place pages reuse it. */
  context: BrowserContext | null;
}

export class ScraperEngine {
  private readonly running = new Map<string, RunningJob>();
  private readonly resumeTimers = new Map<string, NodeJS.Timeout>();
  /** At most this many jobs run at once; the rest wait their turn (default 1). */
  private readonly slots = new SlotQueue(1);

  constructor(
    private readonly dataFolder: string,
    private readonly emit: EmitFn,
    private readonly jobStore: JobStore | null = null,
    private readonly telemetry: SelectorTelemetry | null = null,
    private readonly reviewStore: ReviewStore | null = null,
    private readonly scanStore: ScanStore | null = null,
    /** Current plugin settings (engines, HTTP clients); null = defaults. */
    private readonly pluginSettings: () => PluginSettings | null = () => null
  ) {}

  /** Other jobs of the same campaign, cached: a campaign's chunks do not change once created. */
  private readonly campaignSiblings = new Map<string, string[]>();

  private siblingJobs(jobId: string): string[] {
    const campaignId = this.jobStore?.get(jobId)?.data.campaign_id;
    if (!campaignId || !this.jobStore) return [];
    let ids = this.campaignSiblings.get(campaignId);
    if (!ids) {
      ids = this.jobStore
        .all()
        .filter((j) => j.data.campaign_id === campaignId)
        .map((j) => j.id);
      this.campaignSiblings.set(campaignId, ids);
    }
    return ids.filter((id) => id !== jobId);
  }

  /** What another chunk already learned about this business, if anything. */
  private sharedEnrichment(jobId: string, entry: Entry): Entry | null {
    if (!this.scanStore) return null;
    const siblings = this.siblingJobs(jobId);
    if (siblings.length === 0) return null;
    return this.scanStore.enrichedElsewhere(placeKey(entry), siblings);
  }

  isRunning(jobId: string): boolean {
    return this.running.has(jobId);
  }

  /** True while a job is waiting for a free slot. */
  isQueued(jobId: string): boolean {
    return this.slots.isWaiting(jobId);
  }

  /** How many jobs may run at the same time. */
  setMaxConcurrent(n: unknown): void {
    this.slots.setConcurrency(n);
  }

  get maxConcurrent(): number {
    return this.slots.concurrency;
  }

  /** Stop a running job but keep everything for Resume. */
  pause(jobId: string): void {
    log.info(`Job ${jobId}: pause requested`);
    this.stop(jobId, "pause");
  }

  /** Stop a running job for good (data is kept; it can still be resumed). */
  cancel(jobId: string): void {
    this.clearResumeTimer(jobId);
    this.stop(jobId, "cancel");
  }

  private stop(jobId: string, reason: StopReason): void {
    // A job still waiting for a slot has nothing to abort: take it out of the line.
    if (this.slots.remove(jobId)) {
      log.info(`Job ${jobId}: ${reason} while queued`);
      this.emitStatus(jobId, reason === "cancel" ? "cancelled" : "paused");
      if (reason === "cancel") this.emit("job:cancelled", jobId);
      return;
    }
    const r = this.running.get(jobId);
    if (!r) return;
    r.stopReason = reason;
    r.abortController.abort(reason);
  }

  /** Continue a paused / interrupted / failed / cancelled job from its checkpoint. */
  resume(jobId: string): boolean {
    this.clearResumeTimer(jobId);
    if (this.running.has(jobId) || this.slots.isWaiting(jobId) || !this.jobStore) return false;
    const job = this.jobStore.get(jobId);
    if (!job || job.status === "completed") return false;
    void this.run(job, { resume: true });
    return true;
  }

  private clearResumeTimer(jobId: string): void {
    const t = this.resumeTimers.get(jobId);
    if (t) clearTimeout(t);
    this.resumeTimers.delete(jobId);
  }

  private scheduleResume(jobId: string, ms: number): void {
    this.clearResumeTimer(jobId);
    const resumeAt = new Date(Date.now() + ms).toISOString();
    this.jobStore?.updateData(jobId, { resume_at: resumeAt });
    this.resumeTimers.set(
      jobId,
      setTimeout(() => {
        this.resumeTimers.delete(jobId);
        log.info(`Auto-resuming job ${jobId} after block cooldown`);
        this.resume(jobId);
      }, ms)
    );
    this.emit("job:resume-scheduled", { jobId, resumeAt });
  }

  /** Re-arm auto-resume timers for blocked jobs after an app restart. */
  restoreResumeTimers(): void {
    for (const job of this.jobStore?.all() ?? []) {
      const at = job.data?.resume_at ? Date.parse(String(job.data.resume_at)) : NaN;
      if (job.status === "paused" && Number.isFinite(at))
        this.scheduleResume(job.id, Math.max(5_000, at - Date.now()));
    }
  }

  /**
   * Run (or resume) a job. Runs asynchronously; never throws to the caller.
   *
   * Only `maxConcurrent` jobs run at once. Any further job is marked "queued"
   * and starts when a running one finishes, pauses or is cancelled, so every
   * path that starts a job (a new scan, Resume, an auto-resume after a block)
   * obeys the same limit.
   */
  async run(job: JobRecord, opts: { resume?: boolean } = {}): Promise<void> {
    const jobId = job.id;
    if (this.running.has(jobId) || this.slots.isWaiting(jobId)) return;
    if (this.slots.wouldWait()) {
      log.info(`Job ${jobId}: queued (${this.slots.concurrency} at a time)`);
      this.emitStatus(jobId, "queued");
    }
    const granted = await this.slots.acquire(jobId);
    if (!granted) return; // paused or cancelled while it waited
    try {
      await this.runNow(job, opts);
    } finally {
      this.slots.release();
    }
  }

  private async runNow(job: JobRecord, opts: { resume?: boolean } = {}): Promise<void> {
    const jobId = job.id;
    const data = job.data;
    const resume = !!opts.resume;
    const abortController = new AbortController();
    const runningJob: RunningJob = { abortController };
    this.running.set(jobId, runningJob);
    const signal = abortController.signal;

    const csvPath = path.join(this.dataFolder, `${jobId}.csv`);
    const tileLog = new TileLog(path.join(this.dataFolder, `${jobId}.tiles.jsonl`));
    const settings = this.pluginSettings();
    let transportKind = resolveTransport(data.search_transport, settings?.searchTransport);
    const store = this.scanStore;
    let browser: Browser | null = null;
    let launched: EngineBrowser | null = null;
    let enrichRenderer: EnrichRenderer | null = null;
    let identities: IdentityPool | null = null;
    let pipeline: LeadPipeline<LeadItem> | null = null;
    let blocked: BlockedError | null = null;
    let incomplete = false;
    let finishedNormally = false;

    log.info(
      `Job ${jobId} ${resume ? "resuming" : "starting"}: ${data.keywords?.length ?? 0} keywords`
    );

    try {
      this.jobStore?.updateData(jobId, { failure_reason: null, resume_at: null });
      this.emitStatus(jobId, "running");
      if (!resume || !fs.existsSync(csvPath)) await initCsvFile(csvPath);
      store?.requeueInterruptedTiles(jobId);

      const lat = parseFloat(data.lat ?? "") || 0;
      const lon = parseFloat(data.lon ?? "") || 0;
      const hasGeo = lat !== 0 || lon !== 0;
      const keywords: string[] = data.keywords || [];
      const hl: string = data.lang || "en";
      const zoom: number = data.zoom || 15;
      const radius: number = data.radius || 10000;
      const maxDepth: number = data.depth || 10;
      const enrich: boolean = data.email !== false;
      const fastMode: boolean = data.fast_mode || false;
      const placePages: boolean = data.place_pages || false;
      const delaySec: number = data.delay || 0;
      const maxTimeSec: number = data.max_time || 600;
      const monitorReviews: boolean = data.monitor_reviews || false;
      const dateFilter: ReviewDateFilter | undefined =
        data.reviews_after || data.reviews_before
          ? { after: data.reviews_after, before: data.reviews_before }
          : undefined;
      const deadline = Date.now() + maxTimeSec * 1000;

      // ── Proxies ──────────────────────────────────────────────────────
      let proxies: string[] = data.proxies || [];
      if (proxies.length > 0) {
        this.emit("proxy:health", { jobId, total: proxies.length, healthy: 0 });
        const checks = await checkProxies(proxies);
        proxies = checks.filter((c) => c.ok).map((c) => c.proxy);
        const reasons: Record<string, number> = {};
        for (const c of checks)
          if (!c.ok)
            reasons[c.reason ?? "unreachable"] = (reasons[c.reason ?? "unreachable"] ?? 0) + 1;
        this.emit("proxy:health", {
          jobId,
          total: checks.length,
          healthy: proxies.length,
          reasons,
        });
        if (proxies.length === 0) {
          const why = Object.entries(reasons)
            .map(([r, n]) => `${n} ${r}`)
            .join(", ");
          throw new Error(
            `All ${checks.length} proxies failed the health check (${why}). "auth" = wrong username/password, ` +
              `"blocked" = Google already flags that IP, "unreachable" = proxy down or wrong host/port. ` +
              `Fix them or clear the proxy list to scrape directly.`
          );
        }
      }

      // ── Plugins: engines and HTTP clients ────────────────────────────
      const logLine = (level: "info" | "warn", text: string) => {
        log[level](`Job ${jobId}: ${text}`);
        this.emit("scrape:log", { jobId, level, text });
      };
      const googleEngine = resolveBrowserEngine(settings?.googleBrowser, "google");
      if (googleEngine.fallbackReason)
        logLine("warn", `${googleEngine.fallbackReason} — using Chrome`);
      const enrichEngine = resolveBrowserEngine(settings?.enrichBrowser, "enrich");
      if (enrichEngine.fallbackReason)
        logLine("warn", `${enrichEngine.fallbackReason} — using Chrome`);
      enrichRenderer = new EnrichRenderer(
        enrichEngine.plugin.meta.id === googleEngine.plugin.meta.id ? null : enrichEngine.plugin,
        logLine
      );
      const enrichHttp = resolveHttpClient(settings?.enrichHttp);
      if (enrichHttp.fallbackReason)
        logLine("warn", `${enrichHttp.fallbackReason} — using Node fetch`);
      // Websites are fetched directly (never through Google proxies).
      const enrichSession: HttpSession = enrichHttp.plugin.createSession();
      const searchSessions = new Map<string, HttpSession>();
      if (transportKind === "impit") {
        const impit = resolveHttpClient("impit");
        if (impit.fallbackReason) {
          logLine("warn", `${impit.fallbackReason} — searching with the browser's request API`);
          transportKind = "api";
        }
      }
      const searchSession = (proxy: string | null): HttpSession => {
        const key = proxy ?? "direct";
        let s = searchSessions.get(key);
        if (!s) {
          s = resolveHttpClient("impit").plugin.createSession(proxy ? { proxyUrl: proxy } : {});
          searchSessions.set(key, s);
        }
        return s;
      };

      // ── Browser + identities ─────────────────────────────────────────
      const launchProxy = proxies.length > 0 ? parseProxy(proxies[0]!) : undefined;
      const launchGoogle = async (): Promise<EngineBrowser> => {
        try {
          return await googleEngine.plugin.launch({ proxy: launchProxy, locale: hl });
        } catch (err) {
          if (googleEngine.plugin === patchrightChrome) throw err;
          logLine(
            "warn",
            `${googleEngine.plugin.meta.name} failed to start (${err instanceof Error ? err.message.split("\n")[0] : String(err)}) — using Chrome`
          );
          return patchrightChrome.launch({ proxy: launchProxy, locale: hl });
        }
      };
      launched = await launchGoogle();
      browser = launched.browser;
      log.info(`Browser: ${launched.engine}/${launched.flavor} · UA ${launched.userAgent}`);
      this.emit("scrape:browser", {
        jobId,
        engine: launched.engine,
        flavor: launched.flavor,
        version: launched.browser.version(),
        transport: transportKind,
        enrichHttp: enrichHttp.plugin.meta.id,
        enrichBrowser: enrichRenderer.separate ? enrichEngine.plugin.meta.id : launched.engine,
      });
      const rotator = new ProxyRotator(proxies);
      identities = new IdentityPool(path.join(this.dataFolder, "..", "identities"));
      const browserSlots = new Semaphore(BROWSER_CONCURRENCY);

      // ── Lead pipeline ────────────────────────────────────────────────
      let lastStats = 0;
      const reportStats = (s: PipelineStats, force = false) => {
        if (!force && Date.now() - lastStats < 400) return;
        lastStats = Date.now();
        this.emit("scrape:pipeline", { jobId, ...s, browserPages: browserSlots.inUse });
      };
      pipeline = new LeadPipeline<LeadItem>({
        concurrency: ENRICH_CONCURRENCY,
        signal,
        onStats: (s) => reportStats(s),
        worker: (item) =>
          this.processLeadSafely(item, {
            jobId,
            csvPath,
            signal,
            deadline,
            enrich,
            fastMode,
            placePages,
            monitorReviews,
            dateFilter,
            hl,
            browserSlots,
            identities: identities!,
            launched: () => launched!,
            enrichSession,
            enrichRenderer: enrichRenderer!,
          }),
      });

      // Places found in an earlier run but not yet enriched.
      if (resume && store) {
        const pending = store.pendingPlaces(jobId);
        if (pending.length > 0)
          log.info(`Job ${jobId}: resuming ${pending.length} unfinished leads`);
        if (pending.length > 0)
          this.emit("scrape:log", {
            jobId,
            level: "info",
            text: `Resuming ${pending.length} unfinished leads`,
          });
        for (const p of pending)
          pipeline.push({ keyword: p.keyword, entry: p.entry, context: null });
      }

      // ── Keywords ─────────────────────────────────────────────────────
      for (let ki = 0; ki < keywords.length; ki++) {
        if (signal.aborted || Date.now() > deadline) break;
        const keyword = keywords[ki]!;
        if (delaySec > 0 && ki > 0) await pacedDelay(Math.max(1, delaySec / 2), delaySec);
        this.emit("scrape:progress", {
          jobId,
          keyword,
          keywordIndex: ki + 1,
          totalKeywords: keywords.length,
        });

        let page: Page | null = null;
        try {
          const contextProxy = rotator.next();
          if (contextProxy) log.info(`Keyword "${keyword}" via proxy ${redactProxy(contextProxy)}`);
          const context = await identities.get(launched, contextProxy);
          // The impit transport needs no page; the others search from one.
          page = hasGeo && transportKind === "impit" ? null : await context.newPage();

          if (hasGeo && store) {
            const transport: SearchTransport =
              transportKind === "impit"
                ? httpSessionTransport(searchSession(contextProxy), hl)
                : transportKind === "page"
                  ? pageTransport(page!, hl)
                  : apiTransport(context.request, page, hl);
            await transport.warmUp().catch((err) => log.warn("Warm-up failed:", err));
            const result = await new GridScanner({
              jobId,
              keyword,
              lat,
              lon,
              radiusM: radius,
              userZoom: zoom,
              hl,
              transport,
              store,
              tileLog,
              signal,
              deadline,
              emit: this.emit,
              blockCooldownMs: blockCooldownMs(),
              addPlace: (e) => store.addPlace(jobId, keyword, e),
              onNewPlaces: (entries) => {
                for (const entry of entries) pipeline!.push({ keyword, entry, context });
                this.emitCounts(jobId);
              },
            }).run();
            if (!result.finished) incomplete = true;
            log.info(
              `Keyword "${keyword}": ${result.searches} searches, ${result.newPlaces} new places, ${result.failedTiles} unfinished tiles`
            );
          } else {
            const entries = await this.runNormalSearch(page!, keyword, {
              lat,
              lon,
              zoom,
              radius,
              hl,
              maxDepth,
              hasGeo,
              jobId,
            });
            for (const entry of entries) {
              if (!store || store.addPlace(jobId, keyword, entry))
                pipeline.push({ keyword, entry, context });
            }
            this.emitCounts(jobId);
          }
          await identities.save();
        } catch (err) {
          if (err instanceof BlockedError) throw err;
          log.warn(`Keyword "${keyword}" failed:`, err);
          incomplete = true;
          if (!signal.aborted && isBrowserCrash(err, browser)) {
            log.warn(`Browser crash on keyword "${keyword}" — relaunching`);
            this.emit("scrape:log", {
              jobId,
              level: "warn",
              text: "Browser crashed — relaunching and continuing",
            });
            await launched.close().catch(() => {});
            identities.reset();
            launched = await launchGoogle();
            browser = launched.browser;
          }
        } finally {
          await page?.close().catch(() => {});
        }
      }

      // Let enrichment finish for everything found (unless stopped).
      await pipeline.close();
      reportStats(pipeline.stats, true);
      if (Date.now() > deadline && store && store.pendingPlaces(jobId).length > 0)
        incomplete = true;
      finishedNormally = true;
    } catch (err: unknown) {
      if (err instanceof BlockedError) {
        blocked = err;
      } else if (!signal.aborted) {
        let message = err instanceof Error ? err.message : "Scraping failed";
        let failureReason: string | null = null;
        if (err instanceof BrowserLaunchError) {
          failureReason = err.allMissing ? "browser-missing" : "browser-launch";
        } else if (message.includes("Executable doesn't exist")) {
          message =
            "No usable browser found. Install Google Chrome, or open Settings → Browser and click Install.";
          failureReason = "browser-missing";
        } else if (isBrowserCrash(err, browser)) {
          failureReason = "browser-crash";
        } else if (/prox/i.test(message)) {
          failureReason = "proxies";
        }
        log.error(`Job ${jobId} failed:`, message);
        this.jobStore?.updateData(jobId, { failure_reason: failureReason, error: message });
        this.emitStatus(jobId, "failed");
        this.emit("scrape:error", { jobId, message });
      }
    } finally {
      // Stop in-flight enrichment quickly if we're bailing out.
      if (!finishedNormally) abortController.abort(runningJob.stopReason ?? "stop");
      const stopT0 = Date.now();
      const step = (what: string) =>
        log.info(`Job ${jobId} shutdown: ${what} (+${Date.now() - stopT0} ms)`);
      await pipeline?.drain();
      step("pipeline drained");
      await tileLog.flush();
      await identities?.saveAndCloseAll();
      step("identities saved");
      // Chrome can take several seconds to exit (measured ~6 s). Nothing
      // depends on it, so report the final state now and let it close.
      if (launched) {
        const closing = launched;
        void closing.close().then(
          () => step("browser closed"),
          () => {}
        );
      }
      void enrichRenderer?.close();
      this.running.delete(jobId);
      this.emitCounts(jobId);
    }

    // ── Final state ─────────────────────────────────────────────────────
    const current = this.jobStore?.get(jobId)?.status;
    if (current === "failed") return;
    if (blocked) {
      const reason =
        blocked.reason === "rate_limited"
          ? "rate-limited"
          : blocked.reason === "html"
            ? "html-block"
            : "captcha";
      const delay = autoResumeDelayMs(blocked.reason);
      log.warn(`Job ${jobId} blocked (${reason}); auto-resume in ${Math.round(delay / 60000)} min`);
      this.jobStore?.updateData(jobId, { failure_reason: reason });
      this.emitStatus(jobId, "paused");
      this.emit("scrape:blocked", {
        jobId,
        reason: blocked.reason,
        final: true,
        message: blocked.message,
      });
      this.scheduleResume(jobId, delay);
    } else if (runningJob.stopReason === "pause") {
      this.emitStatus(jobId, "paused");
    } else if (runningJob.stopReason === "cancel") {
      this.emitStatus(jobId, "cancelled");
      this.emit("job:cancelled", jobId);
    } else if (incomplete) {
      // Time limit or unfinished tiles: keep it resumable rather than "completed".
      this.jobStore?.updateData(jobId, { failure_reason: "time-limit" });
      this.emitStatus(jobId, "paused");
    } else {
      this.emitStatus(jobId, "completed");
      this.emit("job:completed", jobId);
    }
  }

  /**
   * Never lose a lead: if enrichment throws (odd website, browser hiccup),
   * log it and save the lead with the data we already have from Google.
   */
  private async processLeadSafely(
    item: LeadItem,
    o: Parameters<ScraperEngine["processLead"]>[1]
  ): Promise<void> {
    try {
      await this.processLead(item, o);
    } catch (err) {
      log.warn(`Enrichment failed for "${item.entry.title}" — saving without website data:`, err);
      if (o.signal.aborted) return; // stays "found"; resume retries it
      try {
        this.scanStore?.completePlace(o.jobId, item.entry);
        await appendEntryToCsv(o.csvPath, item.entry);
        this.emit("scrape:entry", {
          jobId: o.jobId,
          keyword: item.keyword,
          title: item.entry.title,
          lat: item.entry.latitude,
          lon: item.entry.longitude,
          rating: item.entry.reviewRating,
          hasEmail: false,
          hasPhone: !!item.entry.phone,
          email: "",
          method: "none",
        });
      } catch (saveErr) {
        log.error(`Could not save lead "${item.entry.title}":`, saveErr);
      }
    }
  }

  /** Enrich one lead and persist it. */
  private async processLead(
    item: LeadItem,
    o: {
      jobId: string;
      csvPath: string;
      signal: AbortSignal;
      deadline: number;
      enrich: boolean;
      fastMode: boolean;
      placePages: boolean;
      monitorReviews: boolean;
      dateFilter?: ReviewDateFilter;
      hl: string;
      browserSlots: Semaphore;
      identities: IdentityPool;
      launched: () => EngineBrowser;
      enrichSession: HttpSession;
      enrichRenderer: EnrichRenderer;
    }
  ): Promise<void> {
    if (o.signal.aborted || Date.now() > o.deadline) return; // stays "found"; resume continues it
    const entry = item.entry;

    // Place page only when the search response can't provide what's asked:
    // review monitoring / full place pages, or link-only entries (non-geo mode).
    const needPlacePage = !!entry.link && (o.placePages || o.monitorReviews || !entry.title);
    if (needPlacePage) {
      await abortable(
        o.browserSlots.run(async () => {
          if (o.signal.aborted) return;
          const ctx = item.context ?? (await o.identities.get(o.launched(), null));
          const placePage = await ctx.newPage();
          // Closing the page makes any pending navigation reject at once, so
          // Pause/Stop don't wait for slow pages to finish loading.
          const onAbort = () => void placePage.close().catch(() => {});
          o.signal.addEventListener("abort", onAbort, { once: true });
          // Pause may have landed while the page was being created.
          if (o.signal.aborted) onAbort();
          try {
            const result = await fetchPlaceDetails(placePage, entry.link, o.hl, {
              extractEmail: false,
              extractReviews: o.monitorReviews,
              dateFilter: o.dateFilter,
            });
            Object.assign(entry, result.entry, {
              userReviewsExtended: result.entry.userReviewsExtended,
            });
          } catch (err) {
            if (!o.signal.aborted)
              log.warn(`Place page failed for ${entry.title || entry.link}:`, err);
          } finally {
            o.signal.removeEventListener("abort", onAbort);
            await placePage.close().catch(() => {});
          }
        }),
        o.signal
      );
      if (o.signal.aborted) return;
      if (o.monitorReviews && this.reviewStore && entry.userReviewsExtended.length > 0) {
        try {
          const placeRef = entry.cid || entry.placeId || entry.dataId || entry.link;
          const counts = this.reviewStore.upsertBatch(placeRef, o.jobId, entry.userReviewsExtended);
          this.emit("reviews:synced", { jobId: o.jobId, placeRef, title: entry.title, ...counts });
        } catch (err) {
          log.warn("Review monitoring upsert failed:", err);
        }
      }
    }

    let method: "http" | "browser" | "none" = "none";
    // Another chunk of the same campaign may already have looked this business
    // up. Reuse its emails and phones instead of visiting the website again.
    const shared = o.enrich && entry.webSite ? this.sharedEnrichment(o.jobId, entry) : null;
    if (shared) {
      entry.emails = shared.emails;
      entry.websitePhones = shared.websitePhones;
      entry.socials = shared.socials;
      entry.websiteDescription = shared.websiteDescription;
      entry.people = shared.people;
      entry.phoneType = shared.phoneType;
    } else if (o.enrich && entry.webSite && !o.signal.aborted) {
      const http = await abortable(
        enrichWebsiteHttp(entry.webSite, {
          skipSubpages: o.fastMode,
          signal: o.signal,
          http: o.enrichSession,
        }),
        o.signal
      );
      if (!http) return; // paused/stopped mid-fetch: stays "found" for resume
      let site = http.data;
      method = "http";
      if (http.needsBrowser && !o.fastMode && !o.signal.aborted) {
        method = "browser";
        // A separate enrichment engine (Camoufox) first; Chrome if it can't.
        const rendered = o.enrichRenderer.separate
          ? await abortable(o.enrichRenderer.render(entry.webSite), o.signal)
          : null;
        if (o.signal.aborted) return;
        const browserSite =
          rendered ??
          (await abortable(
            o.browserSlots.run(async () => {
              if (o.signal.aborted) return site;
              const ctx = await o.identities.get(o.launched(), null);
              const sitePage = await ctx.newPage();
              const onAbort = () => void sitePage.close().catch(() => {});
              o.signal.addEventListener("abort", onAbort, { once: true });
              // Pause may have landed while the page was being created.
              if (o.signal.aborted) onAbort();
              try {
                return await scrapeWebsiteData(sitePage, entry.webSite);
              } catch {
                return site;
              } finally {
                o.signal.removeEventListener("abort", onAbort);
                await sitePage.close().catch(() => {});
              }
            }),
            o.signal
          ));
        if (!browserSite) return; // paused/stopped while waiting for a browser
        site = browserSite;
      }
      entry.emails = site.emails;
      entry.websitePhones = site.phones;
      entry.socials = site.socials;
      entry.websiteDescription = site.description;
      entry.people = site.people;
      entry.phoneType = site.phoneType;
    }
    if (o.signal.aborted) return; // partial enrichment: leave it for resume

    this.scanStore?.completePlace(o.jobId, entry);
    await appendEntryToCsv(o.csvPath, entry);
    this.emit("scrape:entry", {
      jobId: o.jobId,
      keyword: item.keyword,
      title: entry.title,
      lat: entry.latitude,
      lon: entry.longitude,
      rating: entry.reviewRating,
      hasEmail: entry.emails.length > 0,
      hasPhone: !!entry.phone || entry.websitePhones.length > 0,
      email: entry.emails[0] ?? "",
      method,
    });
  }

  /** Push the persisted totals (unique places, enriched, with email). */
  private emitCounts(jobId: string): void {
    if (!this.scanStore) return;
    this.emit("scrape:counts", { jobId, ...this.scanStore.summary(jobId) });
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
   * Normal mode: navigate to Google Maps, search, scroll to load results,
   * and extract place URLs from the DOM.
   */
  private async runNormalSearch(
    page: Page,
    keyword: string,
    params: {
      lat: number;
      lon: number;
      zoom: number;
      radius: number;
      hl: string;
      maxDepth: number;
      hasGeo: boolean;
      jobId: string;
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
    return typedLinks.map((link) => ({ link }) as Entry);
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
          "reject",
          "decline", // en
          "ablehnen", // de
          "refuser", // fr
          "rifiuta", // it
          "weigeren", // nl
          "recusar", // pt
          "odrzuć", // pl
          "rechazar", // es
        ];
        const buttons = document.querySelectorAll("button, input[type='submit']");
        for (const btn of buttons) {
          const text = (
            (btn as HTMLElement).textContent ||
            (btn as HTMLInputElement).value ||
            ""
          ).toLowerCase();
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
    this.jobStore?.updateStatus(jobId, status);
    this.emit("job:status", { id: jobId, status });
  }
}
