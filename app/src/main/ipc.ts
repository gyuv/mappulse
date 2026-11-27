import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { ScraperEngine } from "./scraper/engine";
import { isStrategy } from "./scraper/strategy";
import { SelectorTelemetry } from "./scraper/telemetry";
import { JobStore } from "./store/jobs";
import { ReviewStore } from "./store/reviews";
import { ScanStore } from "./store/scan-store";
import { CSV_HEADERS, entryToCsvRow } from "./scraper/entry";
import { escapeCsvField } from "./scraper/csv-writer";
import { hasSystemChrome } from "./scraper/browser";
import { ScrapeStartSchema, JobIdSchema, parseDuration } from "./schemas";
import { moduleLogger } from "./logger";
import { checkForUpdateManual, quitAndInstall, setUpdateStatusCallback } from "./updater";

const execFileAsync = promisify(execFile);

const log = moduleLogger("ipc");

const DATA_DIR = path.join(os.homedir(), ".gmaps-scraper");
const DATA_FOLDER = path.join(DATA_DIR, "data");
const DB_PATH = path.join(DATA_DIR, "jobs.db");
const TELEMETRY_DB_PATH = path.join(DATA_DIR, "telemetry.db");
const REVIEWS_DB_PATH = path.join(DATA_DIR, "reviews.db");
const SCAN_DB_PATH = path.join(DATA_DIR, "scan.db");

let jobStore: JobStore | null = null;
let telemetry: SelectorTelemetry | null = null;
let reviewStore: ReviewStore | null = null;
let scanStore: ScanStore | null = null;
let engine: ScraperEngine | null = null;

function ensureDirs(): void {
  fs.mkdirSync(DATA_FOLDER, { recursive: true });
}

function emit(win: BrowserWindow | null, channel: string, data?: unknown): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, data);
  }
}

export function registerIpcHandlers(getWindow: () => BrowserWindow | null): void {
  ensureDirs();

  // Initialize services
  jobStore = new JobStore(DB_PATH);
  telemetry = new SelectorTelemetry(TELEMETRY_DB_PATH);
  reviewStore = new ReviewStore(REVIEWS_DB_PATH);
  scanStore = new ScanStore(SCAN_DB_PATH);
  // Jobs left running by a previous session become "interrupted" (resumable).
  jobStore.resetStaleJobs();
  engine = new ScraperEngine(
    DATA_FOLDER,
    (channel, data) => {
      emit(getWindow(), channel, data);
    },
    jobStore,
    telemetry,
    reviewStore,
    scanStore
  );
  // Blocked jobs waiting for their cooldown resume on their own.
  engine.restoreResumeTimers();

  // ─── Scraping ───────────────────────────────────────────────────────────────

  ipcMain.handle("scrape:start", (_e, req) => {
    if (!engine || !jobStore) throw new Error("Service not initialized");

    const parsed = ScrapeStartSchema.safeParse(req);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => i.message).join("; ");
      throw new Error(msg);
    }
    const input = parsed.data;

    const keywords = input.keywords
      .split("\n")
      .map((k) => k.trim())
      .filter(Boolean);
    if (keywords.length === 0) throw new Error("At least one keyword is required");

    const maxTimeSec = parseDuration(input.max_time);
    if (maxTimeSec < 180) throw new Error("Max time must be at least 3m");

    const proxies = input.proxies
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean);

    // The strategy preset only pre-fills the form (renderer side). What the
    // user submits is exactly what runs, so the map preview always matches
    // the real grid. Overriding zoom or scaling the radius here made the
    // preview lie.
    const strategy = isStrategy(input.strategy) ? input.strategy : "standard";
    const resolved = {
      zoom: input.zoom,
      depth: input.depth,
      radius: input.radius,
      fastMode: input.fast_mode,
    };

    // Fail fast with a clear, actionable message if the browser is missing,
    // instead of creating a job that is guaranteed to crash on launch.
    if (!engine.isBrowserReady()) {
      throw new Error(
        "Playwright browsers are not installed. Open Settings → Playwright Browsers and click Install Now, then try again."
      );
    }

    const jobId = crypto.randomUUID();
    const job = {
      id: jobId,
      name: input.name,
      date: new Date().toISOString(),
      status: "pending",
      data: {
        keywords,
        lang: input.lang,
        zoom: resolved.zoom,
        lat: input.lat,
        lon: input.lon,
        depth: resolved.depth,
        email: input.email,
        fast_mode: resolved.fastMode,
        radius: resolved.radius,
        max_time: maxTimeSec,
        proxies,
        delay: input.delay,
        strategy,
        monitor_reviews: input.monitor_reviews,
        place_pages: input.place_pages,
        search_transport: input.search_transport,
        reviews_after: input.reviews_after,
        reviews_before: input.reviews_before,
      },
    };

    jobStore.create(job);
    log.info(`Job ${jobId} created: "${job.name}" (${keywords.length} keywords)`);

    // Start scraping in background
    engine.run(job).catch((err) => {
      log.error(`Job ${jobId} unhandled error:`, err);
      emit(getWindow(), "scrape:error", err instanceof Error ? err.message : "Unknown error");
    });

    return job;
  });

  const validId = (id: unknown): string => {
    const parsed = JobIdSchema.safeParse(id);
    if (!parsed.success) throw new Error("Invalid job ID");
    return parsed.data;
  };

  ipcMain.handle("scrape:cancel", (_e, id: string) => {
    engine?.cancel(validId(id));
  });

  ipcMain.handle("scrape:pause", (_e, id: string) => {
    engine?.pause(validId(id));
  });

  ipcMain.handle("scrape:resume", (_e, id: string) => {
    if (!engine) throw new Error("Service not initialized");
    if (!engine.isBrowserReady()) {
      throw new Error(
        "No usable browser found. Install Google Chrome, or open Settings → Browser and click Install."
      );
    }
    if (!engine.resume(validId(id)))
      throw new Error("This job can't be resumed (already running or completed).");
  });

  ipcMain.handle("scrape:summary", (_e, id: string) => {
    return scanStore?.summary(validId(id)) ?? null;
  });

  /** Every tile of a job (for drawing a past/paused job on the map). */
  ipcMain.handle("scrape:tiles", (_e, id: string) => {
    return scanStore?.tiles(validId(id)) ?? [];
  });

  ipcMain.handle("scrape:jobs", () => {
    if (!jobStore) return [];
    return jobStore.all();
  });

  ipcMain.handle("scrape:delete", (_e, id: string) => {
    if (!jobStore) return;
    const parsed = JobIdSchema.safeParse(id);
    if (!parsed.success) throw new Error("Invalid job ID");
    if (engine) engine.cancel(id);
    jobStore.delete(id);
    scanStore?.deleteJob(id);
    for (const f of [`${id}.csv`, `${id}.tiles.jsonl`])
      fs.rmSync(path.join(DATA_FOLDER, f), { force: true });
    log.info(`Job ${id} deleted`);
  });

  ipcMain.handle("scrape:results", (_e, id: string, page?: { limit?: number; offset?: number }) => {
    const jobId = validId(id);
    if (!scanStore) throw new Error("Service not initialized");
    const limit = Math.min(Math.max(page?.limit ?? 500, 1), 5000);
    const offset = Math.max(page?.offset ?? 0, 0);
    const rows = scanStore.places(jobId, { limit, offset }).map(entryToCsvRow);
    return { columns: CSV_HEADERS, rows, total: scanStore.summary(jobId).places };
  });

  ipcMain.handle("scrape:export", async (_e, id: string) => {
    const parsed = JobIdSchema.safeParse(id);
    if (!parsed.success) throw new Error("Invalid job ID");
    const win = getWindow();
    if (!win) return "";

    if (!scanStore || scanStore.summary(id).places === 0) throw new Error("No results found");

    const { filePath } = await dialog.showSaveDialog(win, {
      title: "Export Results",
      defaultPath: `results-${id.slice(0, 8)}.csv`,
      filters: [
        { name: "CSV Files", extensions: ["csv"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });

    if (!filePath) return "";
    // Stream from the checkpoint DB (includes leads still being enriched).
    // UTF-8 BOM so Excel opens non-Latin text (Arabic, accents) correctly.
    const out = fs.createWriteStream(filePath, { encoding: "utf-8" });
    out.write("\uFEFF" + CSV_HEADERS.map(escapeCsvField).join(",") + "\n");
    // Page through rows instead of holding a statement iterator open across
    // awaits: a running job writes on the same connection, and better-sqlite3
    // rejects writes while an iterator is open ("connection is busy").
    for (let offset = 0; ; offset += 1000) {
      const batch = scanStore.places(id, { limit: 1000, offset });
      if (batch.length === 0) break;
      const chunk =
        batch.map((e) => entryToCsvRow(e).map(escapeCsvField).join(",")).join("\n") + "\n";
      if (!out.write(chunk)) await new Promise<void>((r) => out.once("drain", () => r()));
    }
    await new Promise<void>((resolve, reject) =>
      out.end((err?: Error | null) => (err ? reject(err) : resolve()))
    );
    return filePath;
  });

  // ─── Playwright ─────────────────────────────────────────────────────────────

  ipcMain.handle("playwright:check", () => {
    // Precise check: does the exact Chromium executable Playwright will
    // launch actually exist on disk?
    if (engine) return engine.isBrowserReady();
    return false;
  });

  ipcMain.handle("playwright:install", async () => {
    const win = getWindow();
    emit(win, "playwright:installing", null);
    try {
      await execFileAsync("npx", ["patchright", "install", "chromium"], { timeout: 300000 });
      emit(win, "playwright:installed", null);
      log.info("Playwright browsers installed");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      log.error(`Playwright install failed: ${msg}`);
      throw new Error(`Playwright install failed: ${msg}`, { cause: err });
    }
  });

  // ─── App ────────────────────────────────────────────────────────────────────

  ipcMain.handle("telemetry:stats", () => {
    if (!telemetry) return [];
    return telemetry.stats();
  });

  ipcMain.handle("reviews:stats", (_e, placeRef?: string) => {
    if (!reviewStore) return { total: 0, by_status: {}, by_rating: {} };
    return reviewStore.stats(placeRef);
  });

  ipcMain.handle("app:openDataFolder", () => {
    void shell.openPath(DATA_FOLDER);
  });

  ipcMain.handle("app:info", () => {
    return {
      version: app.getVersion(),
      dataFolder: DATA_FOLDER,
      // Which browser scrapes: the user's Chrome is the least detectable.
      browser: hasSystemChrome()
        ? "system-chrome"
        : engine?.isBrowserReady()
          ? "bundled"
          : "missing",
    };
  });

  ipcMain.handle("app:checkUpdate", async () => {
    return checkForUpdateManual();
  });

  ipcMain.handle("app:installUpdate", () => {
    quitAndInstall();
  });

  // Forward updater status events to the renderer
  setUpdateStatusCallback((status) => {
    emit(getWindow(), "updater:status", status);
  });
}
