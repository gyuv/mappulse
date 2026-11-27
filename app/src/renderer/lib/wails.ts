/**
 * Typed wrapper around the Electron preload API (window.api).
 * All frontend→main communication flows through this module.
 */
import type {
  ApiEvent,
  ApiInterface,
  Job,
  JobSummary,
  ResultsTable,
  ReviewStats,
  ScrapeRequest,
  SelectorStat,
  TileRow,
} from "../../preload/api-types";

export type {
  ApiInterface,
  Job,
  JobData,
  JobSummary,
  ProxyHealthInfo,
  ResultsTable,
  ReviewStats,
  ScrapeRequest,
  SelectorStat,
  TileRow,
} from "../../preload/api-types";

declare global {
  interface Window {
    api?: ApiInterface;
  }
}

// ─── Electron API accessor ──────────────────────────────────────────────────

/**
 * Resolve the real Electron preload bridge. Rejects immediately if the
 * preload script did not expose window.api (i.e. not running inside Electron).
 */
function callApi<T>(fn: (api: ApiInterface) => Promise<T>): Promise<T> {
  const electronApi = window.api;
  if (!electronApi) {
    return Promise.reject(
      new Error(
        "Electron preload bridge not found (window.api is undefined). " +
          "This app must run inside the Electron shell — start it with `npm run dev`."
      )
    );
  }
  return fn(electronApi);
}

// ─── API ────────────────────────────────────────────────────────────────────

export const api = {
  startScrape: (req: ScrapeRequest): Promise<Job> => callApi((a) => a.startScrape(req)),
  getJobs: (): Promise<Job[]> => callApi((a) => a.getJobs()),
  deleteJob: (id: string): Promise<void> => callApi((a) => a.deleteJob(id)),
  cancelJob: (id: string): Promise<void> => callApi((a) => a.cancelJob(id)),
  pauseJob: (id: string): Promise<void> => callApi((a) => a.pauseJob(id)),
  resumeJob: (id: string): Promise<void> => callApi((a) => a.resumeJob(id)),
  getJobSummary: (id: string): Promise<JobSummary | null> => callApi((a) => a.getJobSummary(id)),
  getJobTiles: (id: string): Promise<TileRow[]> => callApi((a) => a.getJobTiles(id)),
  getResults: (jobId: string, page?: { limit?: number; offset?: number }): Promise<ResultsTable> =>
    callApi((a) => a.getResults(jobId, page)),
  exportResults: (jobId: string): Promise<string> => callApi((a) => a.exportResults(jobId)),

  openDataFolder: (): Promise<void> => callApi((a) => a.openDataFolder()),
  getAppInfo: (): Promise<Record<string, string>> => callApi((a) => a.getAppInfo()),
  checkForUpdate: (): Promise<{ triggered: boolean }> => callApi((a) => a.checkForUpdate()),
  installUpdate: (): Promise<void> => callApi((a) => a.installUpdate()),

  checkPlaywrightInstalled: (): Promise<boolean> => callApi((a) => a.checkPlaywrightInstalled()),
  installPlaywright: (): Promise<void> => callApi((a) => a.installPlaywright()),

  getSelectorHealth: (): Promise<SelectorStat[]> => callApi((a) => a.getSelectorHealth()),
  getReviewStats: (placeRef?: string): Promise<ReviewStats> =>
    callApi((a) => a.getReviewStats(placeRef)),
};

// ─── Events ─────────────────────────────────────────────────────────────────

/** Kept for existing imports; same as ApiEvent. */
export type WailsEvent = ApiEvent;

/**
 * Subscribe to an Electron IPC event. Returns an unsubscribe function.
 * No-ops if the preload bridge is unavailable (e.g. HMR-only browser tab).
 */
export function onEvent(
  event: WailsEvent,
  callback: (...data: unknown[]) => void
): () => void {
  const electronApi = window.api;
  if (!electronApi || typeof electronApi.onEvent !== "function") {
    return () => {};
  }
  return electronApi.onEvent(event, callback);
}
