/**
 * Turn a validated scrape request into a job record. Shared by the renderer
 * (IPC `scrape:start`) and agents (MCP `start_scan`), so both paths apply the
 * same rules and the same error messages. Electron-free.
 */
import crypto from "crypto";
import { ScrapeStartSchema, parseDuration, type ScrapeStartInput } from "./schemas";
import { isStrategy } from "./scraper/strategy";
import type { JobRecord } from "./store/jobs";

export function buildJob(req: unknown): JobRecord {
  const parsed = ScrapeStartSchema.safeParse(req);
  if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
  const input: ScrapeStartInput = parsed.data;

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

  return {
    id: crypto.randomUUID(),
    name: input.name,
    date: new Date().toISOString(),
    status: "pending",
    data: {
      keywords,
      lang: input.lang,
      zoom: input.zoom,
      lat: input.lat,
      lon: input.lon,
      depth: input.depth,
      email: input.email,
      fast_mode: input.fast_mode,
      radius: input.radius,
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
}
