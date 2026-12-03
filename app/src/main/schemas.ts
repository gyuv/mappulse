/**
 * IPC contract schemas — runtime validation for all renderer→main messages.
 * Every IPC handler validates its input against these schemas before processing.
 */
import { z } from "zod";

// ─── Scrape ─────────────────────────────────────────────────────────────────

export const ScrapeStartSchema = z.object({
  name: z.string().max(200).default("Untitled Job"),
  keywords: z.string().min(1, "At least one keyword is required").max(10_000),
  lang: z.string().min(2).max(10).default("en"),
  zoom: z.number().int().min(1).max(21).default(15),
  lat: z
    .string()
    .regex(/^-?\d+(\.\d+)?$/, "Invalid latitude")
    .default("0"),
  lon: z
    .string()
    .regex(/^-?\d+(\.\d+)?$/, "Invalid longitude")
    .default("0"),
  depth: z.number().int().min(1).max(100).default(10),
  email: z.boolean().default(true),
  fast_mode: z.boolean().default(false),
  radius: z.number().min(100).max(500_000).default(10_000),
  max_time: z
    .string()
    .regex(/^\d+(m|s|h)$/, "Format: <number><m|s|h>")
    .default("15m"),
  proxies: z.string().max(50_000).default(""),
  delay: z.number().min(0).max(300).default(0),
  strategy: z.enum(["quick", "standard", "detailed", "deep"]).default("standard"),
  monitor_reviews: z.boolean().default(false),
  /** How grid searches are sent: "api" (Playwright request), "page" (fetch in Chromium) or "impit" (Chrome-TLS HTTP, no browser). */
  search_transport: z.enum(["api", "page", "impit"]).optional(),
  /** Visit each place page for owner, review snippets and rating breakdown (slow). */
  place_pages: z.boolean().default(false),
  reviews_after: z.string().optional(),
  reviews_before: z.string().optional(),
});

export type ScrapeStartInput = z.infer<typeof ScrapeStartSchema>;

// ─── Campaigns ──────────────────────────────────────────────────────────────

export const CampaignStartSchema = z.object({
  name: z.string().trim().min(1, "Give the campaign a name").max(150),
  keywords: z.array(z.string().max(200)).min(1, "At least one keyword is required").max(50),
  strategy: z.enum(["quick", "standard", "detailed", "deep"]).default("standard"),
  lang: z.string().min(2).max(10).default("en"),
  email: z.boolean().default(true),
  max_minutes: z
    .number()
    .int()
    .min(3)
    .max(24 * 60)
    .default(120),
  chunks: z
    .array(
      z.object({
        label: z.string().max(100),
        lat: z.number(),
        lon: z.number(),
        radius_m: z.number(),
      })
    )
    .min(1, "A campaign needs at least one chunk")
    .max(2000, "A campaign can have at most 2000 chunks"),
});

export type CampaignStartInput = z.infer<typeof CampaignStartSchema>;

export const AreaCampaignStartSchema = z.object({
  name: z.string().trim().min(1, "Give the campaign a name").max(150),
  keywords: z.array(z.string().max(200)).min(1, "At least one keyword is required").max(50),
  /** GeoJSON outline; checked in depth by parseArea. */
  area: z.unknown().refine((v) => v !== undefined && v !== null, "Choose an area first"),
  strategy: z.enum(["quick", "standard", "detailed", "deep"]).default("standard"),
  targetTiles: z.number().int().min(20).max(1800).optional(),
  lang: z.string().min(2).max(10).default("en"),
  email: z.boolean().default(true),
  max_minutes: z
    .number()
    .int()
    .min(3)
    .max(24 * 60)
    .default(120),
});

export type AreaCampaignStartInput = z.infer<typeof AreaCampaignStartSchema>;

export const GroupJobsSchema = z.object({
  jobIds: z.array(z.string().uuid("Invalid job ID")).min(2, "Choose at least two jobs").max(500),
  name: z.string().trim().min(1, "Give the campaign a name").max(150),
});

// ─── Job operations ─────────────────────────────────────────────────────────

export const JobIdSchema = z.string().uuid("Invalid job ID");

// ─── Duration parsing ───────────────────────────────────────────────────────

export function parseDuration(s: string): number {
  const match = s.match(/^(\d+)(m|s|h)$/);
  if (!match) return 600;
  const val = parseInt(match[1]!, 10);
  switch (match[2]!) {
    case "s":
      return val;
    case "m":
      return val * 60;
    case "h":
      return val * 3600;
    default:
      return 600;
  }
}
