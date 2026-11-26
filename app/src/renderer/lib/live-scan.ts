/**
 * Live scan store: turns the engine's streaming events (scrape:grid,
 * scrape:tile, scrape:progress, scrape:blocked, scrape:entry, job:status)
 * into one snapshot the map and the live panel can render.
 *
 * A module-level store (not component state) so the live view survives
 * navigating between screens. Updates are coalesced to one notify per
 * animation frame, so a fast scan doesn't re-render React on every event.
 */
import { useSyncExternalStore } from "react";
import { onEvent } from "@/lib/wails";

export type TileStatus =
  | "queued" | "scanning" | "ok" | "empty" | "consent" | "rate_limited" | "captcha"
  | "html" | "parse_error" | "http_error" | "network" | "cancelled";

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
  attempts?: number;
  httpStatus?: number;
  detail?: string;
  saturated?: boolean;
}

export interface LiveLogLine {
  ts: number;
  level: "info" | "ok" | "warn" | "error";
  text: string;
}

export interface LiveScanState {
  jobId: string | null;
  status: string;
  keyword: string;
  transport: string;
  totalCells: number;
  /** Base tiles planned per keyword (replaced when the engine re-plans). */
  plannedByKeyword: Record<string, number>;
  tiles: Map<string, LiveTile>;
  counts: Record<string, number>;
  entriesFound: number;
  entriesWritten: number;
  waitingUntil: number | null;
  waitReason: string | null;
  startedAt: number | null;
  log: LiveLogLine[];
  version: number;
}

const MAX_LOG = 200;

const empty = (): LiveScanState => ({
  jobId: null,
  status: "idle",
  keyword: "",
  transport: "",
  totalCells: 0,
  plannedByKeyword: {},
  tiles: new Map(),
  counts: {},
  entriesFound: 0,
  entriesWritten: 0,
  waitingUntil: null,
  waitReason: null,
  startedAt: null,
  log: [],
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

/** Whether an event belongs to the job we're tracking (events without a jobId are accepted). */
function isOurs(data: { jobId?: string } | undefined): boolean {
  return !!data && (!data.jobId || !state.jobId || data.jobId === state.jobId);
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
};

/** Begin tracking a newly started job (resets the previous snapshot). */
export function trackJob(jobId: string): void {
  state = { ...empty(), jobId, status: "pending", startedAt: Date.now() };
  pushLog("info", "Job started — launching browser…");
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
      jobId: string; keyword: string; totalCells: number; transport?: string;
      replan?: boolean; gridZoom?: number;
      cells?: Array<{ tile: number; lat: number; lon: number; sizeKm: number }>;
    };
    if (!isOurs(d)) return;
    state.keyword = d.keyword;
    state.transport = d.transport ?? state.transport;
    if (d.replan) {
      // Dense area: the engine switched to a finer grid. Drop this keyword's
      // coarse tiles (and their outcome counts) and draw the new plan.
      for (const [k, t] of state.tiles) {
        if (t.keyword !== d.keyword) continue;
        state.tiles.delete(k);
        if (t.status !== "queued" && t.status !== "scanning") {
          state.counts = { ...state.counts, [t.status]: Math.max(0, (state.counts[t.status] ?? 0) - 1) };
        }
      }
      pushLog("warn", `Dense area — switching to a finer grid (z${d.gridZoom}, ${d.totalCells} tiles)`);
    }
    state.plannedByKeyword = { ...state.plannedByKeyword, [d.keyword]: d.totalCells };
    state.totalCells = Object.values(state.plannedByKeyword).reduce((a, b) => a + b, 0);
    for (const c of d.cells ?? []) {
      const key = tileKey(d.keyword, c.tile);
      state.tiles.set(key, {
        key, tile: c.tile, keyword: d.keyword, phase: "base", depth: 0,
        lat: c.lat, lon: c.lon, sizeKm: c.sizeKm, status: "queued",
      });
    }
    state.tiles = new Map(state.tiles);
    if (!d.replan) pushLog("info", `“${d.keyword}”: ${d.totalCells} tiles planned (${d.transport ?? "api"} transport)`);
    commit();
  });

  onEvent("scrape:tile", (raw) => {
    const d = raw as LiveTile & { jobId: string };
    if (!isOurs(d)) return;
    const key = tileKey(d.keyword, d.tile);
    const prev = state.tiles.get(key);
    const next: LiveTile = { ...prev, ...d, key };
    state.tiles = new Map(state.tiles).set(key, next);

    if (d.status !== "scanning") {
      state.counts = { ...state.counts, [d.status]: (state.counts[d.status] ?? 0) + 1 };
      state.waitingUntil = null;
      state.waitReason = null;
      const where = `tile ${d.tile}${d.phase !== "base" ? ` (${d.phase})` : ""}`;
      if (d.status === "ok") {
        pushLog("ok", `${where}: ${d.results} results · ${d.newResults} new${d.saturated ? " · saturated → will split" : ""}`);
      } else if (d.status === "empty") {
        pushLog("info", `${where}: no businesses`);
      } else {
        pushLog(
          d.status === "consent" || d.status === "network" ? "warn" : "error",
          `${where}: ${OUTCOME_LABEL[d.status] ?? d.status}` +
            (d.httpStatus ? ` · HTTP ${d.httpStatus}` : "") +
            (d.attempts && d.attempts > 1 ? ` · ${d.attempts} attempts` : "") +
            (d.detail ? ` · ${d.detail}` : "")
        );
      }
    }
    commit();
  });

  onEvent("scrape:browser", (raw) => {
    const d = raw as { jobId: string; flavor: string; version: string };
    if (!isOurs(d)) return;
    if (d.flavor === "headless-shell") {
      pushLog(
        "warn",
        `Using the built-in headless browser (${d.version}), which Google can identify as automated. ` +
          "Install Google Chrome for fewer blocks."
      );
    } else {
      pushLog("info", `Browser: ${d.flavor === "system-chrome" ? "Google Chrome" : "Chromium"} ${d.version}`);
    }
    commit();
  });

  onEvent("proxy:health", (raw) => {
    const d = raw as { jobId?: string; total: number; healthy: number; reasons?: Record<string, number> };
    if (!isOurs(d) || !d.reasons) return; // the first (pre-check) event has no reasons
    const why = Object.entries(d.reasons).map(([r, n]) => `${n} ${r}`).join(", ");
    pushLog(d.healthy > 0 ? "info" : "error", `Proxies: ${d.healthy}/${d.total} healthy${why ? ` (${why})` : ""}`);
    commit();
  });

  onEvent("scrape:progress", (raw) => {
    const d = raw as { jobId: string; entriesFound?: number };
    if (!isOurs(d)) return;
    if (typeof d.entriesFound === "number") state.entriesFound = d.entriesFound;
    commit();
  });

  onEvent("scrape:entry", (raw) => {
    const d = raw as { jobId: string; title: string };
    if (!isOurs(d)) return;
    state.entriesWritten += 1;
    pushLog("ok", `lead saved: ${d.title}`);
    commit();
  });

  onEvent("scrape:blocked", (raw) => {
    const d = raw as { jobId?: string; reason: string; waitMs?: number; tile?: number };
    if (!isOurs(d)) return;
    if (d.waitMs) {
      state.waitingUntil = Date.now() + d.waitMs;
      state.waitReason = OUTCOME_LABEL[d.reason] ?? d.reason;
      pushLog("warn", `${state.waitReason}${d.tile ? ` on tile ${d.tile}` : ""} — waiting ${Math.round(d.waitMs / 1000)}s`);
    } else {
      pushLog("error", `Blocked: ${OUTCOME_LABEL[d.reason] ?? d.reason}`);
    }
    commit();
  });

  onEvent("job:status", (raw) => {
    const d = raw as { id: string; status: string };
    if (!d || d.id !== state.jobId) return;
    state.status = d.status;
    if (d.status !== "running") {
      state.waitingUntil = null;
      // Tiles still marked scanning when the job ends never finished.
      let changed = false;
      const tiles = new Map(state.tiles);
      for (const [k, t] of tiles) {
        if (t.status === "scanning") { tiles.set(k, { ...t, status: "cancelled" }); changed = true; }
      }
      if (changed) state.tiles = tiles;
      pushLog(d.status === "completed" ? "ok" : d.status === "failed" ? "error" : "info", `Job ${d.status}`);
    }
    commit();
  });

  onEvent("scrape:error", (msg) => {
    if (!state.jobId) return;
    pushLog("error", typeof msg === "string" ? msg : "Scrape error");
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
