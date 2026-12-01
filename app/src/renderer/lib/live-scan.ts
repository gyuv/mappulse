/**
 * Live scan store: turns the engine's streaming events into one snapshot the
 * map and the live panel render. Module-level (not component state) so the
 * view survives navigation; updates are coalesced to one notify per frame.
 *
 * It can also show any past job: `openJob()` loads its persisted tiles and
 * totals from the checkpoint DB, so paused/interrupted jobs look exactly like
 * they did when they stopped, and Resume continues from there.
 */
import { useSyncExternalStore } from "react";
import { api, onEvent, type Job, type JobSummary } from "@/lib/wails";

export type TileStatus =
  | "queued"
  | "scanning"
  | "ok"
  | "empty"
  | "consent"
  | "rate_limited"
  | "captcha"
  | "html"
  | "parse_error"
  | "http_error"
  | "network"
  | "cancelled";

export interface LiveTile {
  key: string;
  tile: number;
  keyword: string;
  phase: string;
  depth: number;
  lat: number;
  lon: number;
  sizeKm: number;
  status: TileStatus;
  results?: number;
  newResults?: number;
  inTile?: number;
  attempts?: number;
  httpStatus?: number;
  detail?: string | null;
  saturated?: boolean;
}

export interface LiveLead {
  lat: number;
  lon: number;
  title: string;
  hasEmail: boolean;
  email: string;
}

export interface LiveLogLine {
  ts: number;
  level: "info" | "ok" | "warn" | "error";
  text: string;
}

export interface PipelineSnapshot {
  queued: number;
  active: number;
  done: number;
  browserPages: number;
}

export interface LiveScanState {
  jobId: string | null;
  jobName: string;
  status: string;
  failureReason: string | null;
  resumeAt: string | null;
  keyword: string;
  /** The settings the opened job was started with, to fill the New Scan form. */
  config: Job["data"] | null;
  transport: string;
  browser: string;
  plannedByKeyword: Record<string, number>;
  tiles: Map<string, LiveTile>;
  leads: LiveLead[];
  summary: JobSummary | null;
  pipeline: PipelineSnapshot | null;
  /** Wall-clock start of the current run (for rate / ETA). */
  startedAt: number | null;
  /** Base tiles already finished when the current run started (ETA baseline). */
  doneAtStart: number;
  log: LiveLogLine[];
  /** Tile shown in the inspector (map click). */
  selectedTile: string | null;
  version: number;
}

const MAX_LOG = 300;
const MAX_LEADS = 5000;

const empty = (): LiveScanState => ({
  jobId: null,
  jobName: "",
  status: "idle",
  failureReason: null,
  resumeAt: null,
  keyword: "",
  config: null,
  transport: "",
  browser: "",
  plannedByKeyword: {},
  tiles: new Map(),
  leads: [],
  summary: null,
  pipeline: null,
  startedAt: null,
  doneAtStart: 0,
  log: [],
  selectedTile: null,
  version: 0,
});

let state = empty();
const listeners = new Set<() => void>();
let scheduled = false;

function commit(): void {
  state = { ...state, version: state.version + 1 };
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    listeners.forEach((l) => l());
  });
}

function pushLog(level: LiveLogLine["level"], text: string): void {
  state.log = [{ ts: Date.now(), level, text }, ...state.log].slice(0, MAX_LOG);
}

const tileKey = (keyword: string, tile: number) => `${keyword}#${tile}`;

function isOurs(data: { jobId?: string } | undefined): boolean {
  return !!data && !!state.jobId && (!data.jobId || data.jobId === state.jobId);
}

export const OUTCOME_LABEL: Record<string, string> = {
  ok: "results",
  empty: "empty",
  consent: "consent wall",
  rate_limited: "rate-limited (429)",
  captcha: "CAPTCHA",
  html: "block page",
  parse_error: "parse error",
  http_error: "HTTP error",
  network: "network error",
  cancelled: "cancelled",
  queued: "queued",
  scanning: "scanning",
};

export const REASON_LABEL: Record<string, string> = {
  captcha: "Google showed a CAPTCHA",
  "rate-limited": "Google rate-limited this connection (429)",
  "html-block": "Google served a block page",
  "time-limit": "Max job time reached",
  "browser-crash": "The browser crashed",
  "browser-missing": "No usable browser installed",
  "browser-launch": "The browser could not start (see the log). Resume to try again",
  proxies: "All proxies failed",
};

/** Tile counts by status, derived from tiles (never drifts on replan/resume). */
export function tileCounts(tiles: Map<string, LiveTile>): Record<string, number> {
  const c: Record<string, number> = {};
  for (const t of tiles.values()) c[t.status] = (c[t.status] ?? 0) + 1;
  return c;
}

export function baseTileProgress(tiles: Map<string, LiveTile>): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const t of tiles.values()) {
    if (t.phase !== "base") continue;
    total++;
    if (t.status === "ok" || t.status === "empty") done++;
  }
  return { done, total };
}

type TileInput = Omit<LiveTile, "key" | "keyword" | "status"> & { status: string };

function toLiveTile(keyword: string, t: TileInput): LiveTile {
  return {
    ...t,
    key: tileKey(keyword, t.tile),
    keyword,
    status: t.status as TileStatus,
    saturated:
      t.saturated ?? (t.status === "ok" && (t.results ?? 0) >= 100 && (t.inTile ?? 0) >= 20),
  };
}

/** Begin tracking a newly started job (resets the previous snapshot). */
export function trackJob(jobId: string, name = ""): void {
  // The engine starts the moment the job is created, so its first status
  // events can arrive before this runs: assume running, then sync once.
  state = { ...empty(), jobId, jobName: name, status: "running", startedAt: Date.now() };
  pushLog("info", "Job started, launching the browser");
  commit();
  void api.getJobs().then((jobs) => {
    const j = jobs.find((x) => x.id === jobId);
    if (j && state.jobId === jobId && j.status !== state.status) {
      state.status = j.status;
      state.failureReason = j.data?.failure_reason ?? null;
      commit();
    }
  });
}

/**
 * Show any job on the map from its checkpoint (paused, interrupted, finished),
 * and keep tracking it so a Resume streams into the same view.
 */
export async function openJob(job: Job): Promise<void> {
  const [tiles, summary] = await Promise.all([api.getJobTiles(job.id), api.getJobSummary(job.id)]);
  const map = new Map<string, LiveTile>();
  const planned: Record<string, number> = {};
  for (const t of tiles) {
    const lt = toLiveTile(t.keyword, { ...t, detail: t.detail });
    // A tile left "scanning" by a crash is effectively queued.
    if (lt.status === "scanning") lt.status = "queued";
    map.set(lt.key, lt);
    if (t.phase === "base") planned[t.keyword] = (planned[t.keyword] ?? 0) + 1;
  }
  state = {
    ...empty(),
    jobId: job.id,
    jobName: job.name,
    status: job.status,
    failureReason: job.data?.failure_reason ?? null,
    resumeAt: job.data?.resume_at ?? null,
    keyword: job.data?.keywords?.[0] ?? "",
    config: job.data ?? null,
    plannedByKeyword: planned,
    tiles: map,
    summary,
    doneAtStart: baseTileProgress(map).done,
  };
  pushLog(
    "info",
    `Opened “${job.name || "Untitled"}” (${job.status}), ${summary?.places ?? 0} leads saved`
  );
  commit();
}

export function selectTile(key: string | null): void {
  state.selectedTile = key;
  commit();
}

export function clearLiveScan(): void {
  state = empty();
  commit();
}

let started = false;

/** Subscribe to engine events once for the app's lifetime. */
export function startLiveScanListener(): void {
  if (started) return;
  started = true;

  onEvent("scrape:grid", (raw) => {
    const d = raw as {
      jobId: string;
      keyword: string;
      totalCells: number;
      transport?: string;
      replan?: boolean;
      gridZoom?: number;
      cells?: Array<
        Omit<TileInput, "status" | "phase" | "depth"> & {
          status?: string;
          phase?: string;
          depth?: number;
        }
      >;
    };
    if (!isOurs(d)) return;
    state.keyword = d.keyword;
    state.transport = d.transport ?? state.transport;
    // Replace this keyword's tiles with the plan (covers fresh, resumed and re-planned grids).
    const tiles = new Map([...state.tiles].filter(([, t]) => t.keyword !== d.keyword));
    for (const c of d.cells ?? []) {
      const lt = toLiveTile(d.keyword, {
        ...c,
        status: c.status ?? "queued",
        phase: c.phase ?? "base",
        depth: c.depth ?? 0,
      });
      if (lt.status === "scanning") lt.status = "queued";
      tiles.set(lt.key, lt);
    }
    state.tiles = tiles;
    state.plannedByKeyword = { ...state.plannedByKeyword, [d.keyword]: d.totalCells };
    if (d.replan) {
      pushLog(
        "warn",
        `Dense area: switching to a finer grid (z${d.gridZoom}, ${d.totalCells} tiles)`
      );
    } else {
      const done = (d.cells ?? []).filter((c) => c.status === "ok" || c.status === "empty").length;
      pushLog(
        "info",
        `“${d.keyword}”: ${d.totalCells} tiles planned` +
          (done > 0 ? `, ${done} already done, resuming` : "")
      );
    }
    commit();
  });

  onEvent("scrape:tile", (raw) => {
    const d = raw as LiveTile & { jobId: string };
    if (!isOurs(d)) return;
    const lt = toLiveTile(d.keyword, d);
    state.tiles = new Map(state.tiles).set(lt.key, lt);

    if (d.status !== "scanning" && d.status !== "queued") {
      state.resumeAt = null;
      const where = `tile ${d.tile}${d.phase !== "base" ? ` (${d.phase})` : ""}`;
      if (d.status === "ok") {
        pushLog(
          "ok",
          `${where}: ${d.results} results, ${d.newResults} new${lt.saturated ? ", dense, splitting" : ""}`
        );
      } else if (d.status === "empty") {
        pushLog("info", `${where}: no businesses`);
      } else {
        pushLog(
          d.status === "consent" || d.status === "network" ? "warn" : "error",
          `${where}: ${OUTCOME_LABEL[d.status] ?? d.status}` +
            (d.httpStatus ? `, HTTP ${d.httpStatus}` : "") +
            (d.attempts && d.attempts > 1 ? `, ${d.attempts} attempts` : "") +
            (d.detail ? `, ${d.detail}` : "")
        );
      }
    }
    commit();
  });

  onEvent("scrape:browser", (raw) => {
    const d = raw as { jobId: string; flavor: string; version: string };
    if (!isOurs(d)) return;
    state.browser =
      d.flavor === "system-chrome" ? `Google Chrome ${d.version}` : `Chromium ${d.version}`;
    if (d.flavor === "headless-shell") {
      pushLog(
        "warn",
        `Using the built-in headless browser (${d.version}), which Google can identify as automated. Install Google Chrome for fewer blocks.`
      );
    } else {
      pushLog("info", `Browser: ${state.browser}`);
    }
    commit();
  });

  onEvent("proxy:health", (raw) => {
    const d = raw as {
      jobId?: string;
      total: number;
      healthy: number;
      reasons?: Record<string, number>;
    };
    if (!isOurs(d) || !d.reasons) return;
    const why = Object.entries(d.reasons)
      .map(([r, n]) => `${n} ${r}`)
      .join(", ");
    pushLog(
      d.healthy > 0 ? "info" : "error",
      `Proxies: ${d.healthy}/${d.total} healthy${why ? ` (${why})` : ""}`
    );
    commit();
  });

  onEvent("scrape:counts", (raw) => {
    const d = raw as JobSummary & { jobId: string };
    if (!isOurs(d)) return;
    state.summary = d;
    commit();
  });

  onEvent("scrape:pipeline", (raw) => {
    const d = raw as PipelineSnapshot & { jobId: string };
    if (!isOurs(d)) return;
    state.pipeline = {
      queued: d.queued,
      active: d.active,
      done: d.done,
      browserPages: d.browserPages,
    };
    commit();
  });

  onEvent("scrape:entry", (raw) => {
    const d = raw as {
      jobId: string;
      title: string;
      lat: number;
      lon: number;
      hasEmail: boolean;
      email: string;
      method: string;
    };
    if (!isOurs(d)) return;
    if (state.summary) {
      state.summary = {
        ...state.summary,
        placesDone: state.summary.placesDone + 1,
        withEmail: state.summary.withEmail + (d.hasEmail ? 1 : 0),
      };
    }
    if (Number.isFinite(d.lat) && d.lat !== 0) {
      state.leads = [
        ...state.leads,
        { lat: d.lat, lon: d.lon, title: d.title, hasEmail: d.hasEmail, email: d.email },
      ].slice(-MAX_LEADS);
    }
    pushLog(
      "ok",
      `Lead: ${d.title}${d.email ? `, ${d.email}` : ""}${d.method === "browser" ? " (via browser)" : ""}`
    );
    commit();
  });

  onEvent("scrape:log", (raw) => {
    const d = raw as { jobId: string; level: LiveLogLine["level"]; text: string };
    if (!isOurs(d)) return;
    pushLog(d.level, d.text);
    commit();
  });

  onEvent("scrape:blocked", (raw) => {
    const d = raw as {
      jobId?: string;
      reason: string;
      waitMs?: number;
      tile?: number;
      final?: boolean;
      message?: string;
    };
    if (!isOurs(d)) return;
    if (d.waitMs) {
      state.resumeAt = new Date(Date.now() + d.waitMs).toISOString();
      pushLog(
        "warn",
        `${OUTCOME_LABEL[d.reason] ?? d.reason}${d.tile ? ` on tile ${d.tile}` : ""}: cooling down ${Math.round(d.waitMs / 1000)}s`
      );
    } else if (d.final) {
      pushLog("error", `${d.message ?? "Blocked by Google"} Paused; nothing is lost.`);
    }
    commit();
  });

  onEvent("job:resume-scheduled", (raw) => {
    const d = raw as { jobId: string; resumeAt: string };
    if (!isOurs(d)) return;
    state.resumeAt = d.resumeAt;
    pushLog("info", `Will resume automatically at ${new Date(d.resumeAt).toLocaleTimeString()}`);
    commit();
  });

  onEvent("job:status", (raw) => {
    const d = raw as { id: string; status: string };
    if (!d || d.id !== state.jobId) return;
    const prev = state.status;
    state.status = d.status;
    if (d.status === "running") {
      state.failureReason = null;
      if (prev !== "running") {
        state.startedAt = Date.now();
        state.doneAtStart = baseTileProgress(state.tiles).done;
        if (prev !== "pending") pushLog("info", "Resumed from checkpoint");
      }
    } else {
      state.pipeline = state.pipeline ? { ...state.pipeline, active: 0 } : null;
      const tiles = new Map(state.tiles);
      for (const [k, t] of tiles)
        if (t.status === "scanning") tiles.set(k, { ...t, status: "queued" });
      state.tiles = tiles;
      pushLog(
        d.status === "completed" ? "ok" : d.status === "failed" ? "error" : "info",
        `Job ${d.status}${d.status === "paused" ? ". Progress is saved; resume continues from here" : ""}`
      );
      // Pick up failure_reason / resume_at written by the engine.
      void api.getJobs().then((jobs) => {
        const j = jobs.find((x) => x.id === d.id);
        if (j && state.jobId === d.id) {
          state.failureReason = j.data?.failure_reason ?? null;
          state.resumeAt = j.data?.resume_at ?? state.resumeAt;
          commit();
        }
      });
    }
    commit();
  });

  onEvent("scrape:error", (raw) => {
    if (!state.jobId) return;
    const d = raw as { jobId?: string; message?: string } | string;
    if (typeof d === "object" && d?.jobId && d.jobId !== state.jobId) return;
    pushLog("error", typeof d === "string" ? d : (d?.message ?? "Scrape error"));
    commit();
  });
}

export function useLiveScan(): LiveScanState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state
  );
}
