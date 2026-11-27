/**
 * Types shared by the preload bridge and the renderer. Types only (no runtime
 * code), so both the preload build and the renderer bundle can import it.
 */

export interface JobData {
  keywords: string[];
  lang: string;
  zoom: number;
  lat: string;
  lon: string;
  depth: number;
  email: boolean;
  fast_mode: boolean;
  radius: number;
  max_time: number;
  proxies: string[];
  delay: number;
  /** Strategy preset the job was started with (absent for legacy jobs). */
  strategy?: string;
  monitor_reviews?: boolean;
  reviews_after?: string;
  reviews_before?: string;
  /** Why the job failed or paused (e.g. "captcha", "rate-limited", "time-limit"). */
  failure_reason?: string | null;
  /** When a blocked job will auto-resume (ISO time). */
  resume_at?: string | null;
  /** Last error message for failed jobs. */
  error?: string;
  place_pages?: boolean;
  search_transport?: "api" | "page";
}

export interface Job {
  id: string;
  name: string;
  date: string;
  status: string;
  data: JobData;
}

export interface JobSummary {
  tilesTotal: number;
  tilesDone: number;
  tilesFailed: number;
  places: number;
  placesDone: number;
  withEmail: number;
  withPhone: number;
}

export interface TileRow {
  keyword: string;
  tile: number;
  parent: number | null;
  phase: string;
  depth: number;
  lat: number;
  lon: number;
  zoom: number;
  sizeKm: number;
  status: string;
  results: number;
  newResults: number;
  /** Results inside the tile's own footprint (density signal). */
  inTile?: number;
  attempts: number;
  httpStatus: number;
  detail: string | null;
}

export interface ResultsTable {
  columns: string[];
  rows: string[][];
  total: number;
}

export interface ScrapeRequest {
  name: string;
  keywords: string;
  lang: string;
  zoom: number;
  lat: string;
  lon: string;
  depth: number;
  email: boolean;
  fast_mode: boolean;
  radius: number;
  max_time: string;
  proxies: string;
  delay: number;
  strategy: string;
  monitor_reviews: boolean;
  search_transport?: "api" | "page";
  place_pages?: boolean;
  reviews_after?: string;
  reviews_before?: string;
}

export interface ProxyHealthInfo {
  total: number;
  healthy: number;
}

export interface SelectorStat {
  selector: string;
  hits: number;
  misses: number;
  last_seen: string;
  /** misses / (hits + misses), 0–1. */
  miss_rate: number;
}

export interface ReviewStats {
  total: number;
  by_status: Record<string, number>;
  by_rating: Record<string, number>;
}

export type ApiEvent =
  | "job:status"
  | "job:completed"
  | "job:cancelled"
  | "job:resume-scheduled"
  | "playwright:installing"
  | "playwright:installed"
  | "scrape:error"
  | "scrape:progress"
  | "scrape:entry"
  | "scrape:grid"
  | "scrape:tile"
  | "scrape:browser"
  | "scrape:pipeline"
  | "scrape:counts"
  | "scrape:log"
  | "proxy:health"
  | "scrape:blocked"
  | "reviews:synced"
  | "updater:status";

/** The API the preload script exposes as `window.api`. */
export interface ApiInterface {
  startScrape(req: ScrapeRequest): Promise<Job>;
  getJobs(): Promise<Job[]>;
  deleteJob(id: string): Promise<void>;
  cancelJob(id: string): Promise<void>;
  pauseJob(id: string): Promise<void>;
  resumeJob(id: string): Promise<void>;
  getJobSummary(id: string): Promise<JobSummary | null>;
  getJobTiles(id: string): Promise<TileRow[]>;
  getResults(id: string, page?: { limit?: number; offset?: number }): Promise<ResultsTable>;
  exportResults(id: string): Promise<string>;
  checkPlaywrightInstalled(): Promise<boolean>;
  installPlaywright(): Promise<void>;
  openDataFolder(): Promise<void>;
  getAppInfo(): Promise<Record<string, string>>;
  getSelectorHealth(): Promise<SelectorStat[]>;
  getReviewStats(placeRef?: string): Promise<ReviewStats>;
  checkForUpdate(): Promise<{ triggered: boolean }>;
  installUpdate(): Promise<void>;
  onEvent(event: ApiEvent, callback: (...args: unknown[]) => void): () => void;
}
