/**
 * Split a large area into circular chunks, each small enough for one scan.
 *
 * A scan searches one circle, so an area is covered by a lattice of circles
 * (see coverWithCircles). The circle size is chosen from the number of tile
 * searches it will make: the planner uses the same tile planner as the scan
 * itself, so the estimate matches what will run. No AI, no network.
 */
import type { CampaignChunk } from "./campaign-service";
import { areaBounds, areaSizeKm2, coverWithCircles, type Area } from "./scraper/geometry";
import { cellSizeKmForZoom, distanceKm, planBaseTiles } from "./scraper/grid";
import { isStrategy, STRATEGIES, type Strategy } from "./scraper/strategy";

export const DEFAULT_TARGET_TILES = 400;
export const MIN_CHUNK_RADIUS_M = 500;
export const MAX_CHUNK_RADIUS_M = 50_000;
/** Stop planning past this many chunks: nobody wants to run more. */
const PLAN_LIMIT = 5000;
/**
 * Seconds per tile search, from a measured run (52 searches in 106 s with
 * email lookups running alongside). A rough guide only: Google may slow a
 * big scan down.
 */
export const SECONDS_PER_TILE = 2;

export interface PlanOptions {
  strategy?: string;
  /** Aim for about this many tile searches per chunk (default 400). */
  targetTiles?: number;
  /** The most chunks one campaign may have. */
  maxChunks?: number;
}

export interface ChunkPlan {
  strategy: Strategy;
  areaKm2: number;
  radiusM: number;
  /** Chunks needed to cover the area, even if that is more than allowed. */
  chunkCount: number;
  /** The chunks, or an empty list when there are more than `maxChunks`. */
  chunks: CampaignChunk[];
  /** True when the area needs more chunks than allowed. */
  tooMany: boolean;
  /** Tile searches in total (before any refinement of busy tiles). */
  totalTiles: number;
  /** How long the base tile searches would take one scan after another. */
  estimatedMinutes: number;
  warnings: string[];
}

function tileCount(lat: number, zoom: number, radiusM: number): number {
  return planBaseTiles(lat, 0, radiusM, zoom).cells.length;
}

/**
 * A scan caps its base tiles (MAX_BASE_CELLS) by making the tiles bigger, which
 * spreads the searches thin. A campaign chunk should stay below that cap so
 * every tile keeps its natural, overlapping size.
 */
function isUncapped(lat: number, zoom: number, radiusM: number): boolean {
  const plan = planBaseTiles(lat, 0, radiusM, zoom);
  return plan.cellSizeKm <= cellSizeKmForZoom(lat, plan.gridZoom) * 1.0001;
}

/**
 * The biggest radius (m) whose circle makes at most `targetTiles` tile searches
 * at this latitude, without hitting the scan's tile cap.
 */
export function radiusForTargetTiles(lat: number, zoom: number, targetTiles: number): number {
  const fits = (r: number) => tileCount(lat, zoom, r) <= targetTiles && isUncapped(lat, zoom, r);
  if (fits(MAX_CHUNK_RADIUS_M)) return MAX_CHUNK_RADIUS_M;
  if (!fits(MIN_CHUNK_RADIUS_M)) return MIN_CHUNK_RADIUS_M;
  let lo = MIN_CHUNK_RADIUS_M;
  let hi = MAX_CHUNK_RADIUS_M;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  let r = Math.floor(lo);
  while (r > MIN_CHUNK_RADIUS_M && !fits(r)) r -= 1;
  return r;
}

export function planChunks(area: Area, opts: PlanOptions = {}): ChunkPlan {
  const strategy: Strategy = isStrategy(opts.strategy) ? opts.strategy : "standard";
  const zoom = STRATEGIES[strategy].zoom;
  const target = Math.max(20, Math.floor(opts.targetTiles ?? DEFAULT_TARGET_TILES));
  const maxChunks = opts.maxChunks ?? 2000;

  const b = areaBounds(area);
  const midLat = (b.minLat + b.maxLat) / 2;
  const radiusM = radiusForTargetTiles(midLat, zoom, target);
  const areaKm2 = areaSizeKm2(area);

  // A small area fits in one circle: use one, sized to the area, instead of
  // several overlapping ones.
  const midLon = (b.minLon + b.maxLon) / 2;
  let reach = 0;
  for (const poly of area.polygons)
    for (const [lon, lat] of poly[0]!)
      reach = Math.max(reach, distanceKm(midLat, midLon, lat, lon));
  const single = reach * 1000 * 1.02 <= radiusM;
  const chunkRadiusM = single
    ? Math.min(radiusM, Math.max(MIN_CHUNK_RADIUS_M, Math.ceil(reach * 1020)))
    : radiusM;

  const centres = single ? [{ lat: midLat, lon: midLon }] : coverWithCircles(area, radiusM / 1000);
  const tooMany = centres.length > maxChunks;
  const counted = centres.length > PLAN_LIMIT ? centres.slice(0, PLAN_LIMIT) : centres;
  const totalTiles = counted.reduce((n, c) => n + tileCount(c.lat, zoom, chunkRadiusM), 0);

  const warnings: string[] = [];
  if (tooMany)
    warnings.push(
      `This area needs ${centres.length > PLAN_LIMIT ? `more than ${PLAN_LIMIT}` : centres.length} chunks, more than the ${maxChunks} allowed. Choose a smaller area (a city or a district), or run it as several campaigns.`
    );
  else if (totalTiles * SECONDS_PER_TILE > 24 * 3600)
    warnings.push(
      "This would take more than a day of scanning, and Google may slow or block a scan that long. Consider a smaller area."
    );
  if (centres.length === 0) warnings.push("No chunk touches this area.");

  return {
    strategy,
    areaKm2,
    radiusM: chunkRadiusM,
    chunkCount: centres.length,
    chunks: tooMany
      ? []
      : centres.map((c, i) => ({
          label: `Chunk ${i + 1}`,
          lat: Number(c.lat.toFixed(6)),
          lon: Number(c.lon.toFixed(6)),
          radius_m: chunkRadiusM,
        })),
    tooMany,
    totalTiles,
    estimatedMinutes: Math.round((totalTiles * SECONDS_PER_TILE) / 60),
    warnings,
  };
}
