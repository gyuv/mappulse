/**
 * Turn a saved job back into the New Scan form's values, so opening or
 * resuming a job shows what it was started with (keywords, name, centre,
 * radius, strategy…) instead of an empty form.
 *
 * Pure, so it is easy to test.
 */
import type { ScrapeFormState } from "@/components/scrape-config-panel";
import type { JobData } from "@/lib/wails";

/** Seconds as the form's "15m" / "2h" / "90s" text. */
export function durationText(seconds: number | undefined): string | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${Math.round(seconds)}s`;
}

/**
 * Only the fields the job actually has: anything an older job lacks keeps the
 * form's current value, so a legacy job never blanks a setting.
 */
export function formFromJob(job: {
  name?: string;
  data?: Partial<JobData> | null;
}): Partial<ScrapeFormState> {
  const d = job.data ?? {};
  const out: Partial<ScrapeFormState> = {};
  if (job.name) out.name = job.name;
  if (d.keywords?.length) out.keywords = d.keywords.join("\n");
  if (d.lang) out.lang = d.lang;
  if (d.lat) out.lat = String(d.lat);
  if (d.lon) out.lon = String(d.lon);
  if (typeof d.radius === "number") out.radius = d.radius;
  if (typeof d.zoom === "number") out.zoom = d.zoom;
  if (typeof d.depth === "number") out.depth = d.depth;
  if (typeof d.email === "boolean") out.email = d.email;
  if (typeof d.fast_mode === "boolean") out.fastMode = d.fast_mode;
  const maxTime = durationText(d.max_time);
  if (maxTime) out.maxTime = maxTime;
  if (typeof d.delay === "number") out.delay = d.delay;
  if (d.proxies?.length) out.proxies = d.proxies.join("\n");
  if (d.strategy) out.strategy = d.strategy;
  if (typeof d.monitor_reviews === "boolean") out.monitorReviews = d.monitor_reviews;
  if (typeof d.place_pages === "boolean") out.placePages = d.place_pages;
  if (d.search_transport) out.searchTransport = d.search_transport;
  if (d.reviews_after) out.reviewsAfter = d.reviews_after;
  if (d.reviews_before) out.reviewsBefore = d.reviews_before;
  return out;
}
