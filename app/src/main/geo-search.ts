/**
 * Find the outline of a place (a city, a province, a district) by name, using
 * OpenStreetMap's free Nominatim service. The user sees the outline on the map
 * before anything starts, so a wrong match is caught by eye.
 *
 * Runs in the main process only (the renderer has no network access of its own).
 */
import {
  parseArea,
  simplifyArea,
  areaBounds,
  areaSizeKm2,
  areaToGeoJson,
} from "./scraper/geometry";

export interface BoundaryCandidate {
  label: string;
  /** What OpenStreetMap calls it, e.g. "administrative" or "city". */
  kind: string;
  /** GeoJSON MultiPolygon, simplified. */
  geojson: ReturnType<typeof areaToGeoJson>;
  bounds: { minLat: number; minLon: number; maxLat: number; maxLon: number };
  areaKm2: number;
}

type FetchLike = (
  url: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> }
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface NominatimRow {
  display_name?: string;
  type?: string;
  class?: string;
  geojson?: unknown;
  boundingbox?: string[];
}

export interface SearchBoundaryOptions {
  countryCode?: string;
  /** Construct a rectangular area from Nominatim's boundingbox when no polygon exists. */
  allowBboxFallback?: boolean;
}

const OUTLINE_TOLERANCE_KM = 0.1;
const MIN_BBOX_SPAN_DEG = 0.02;

function polygonFromBbox(
  raw: string[] | undefined
): { type: "Polygon"; coordinates: number[][][] } | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  let south = Number(raw[0]);
  let north = Number(raw[1]);
  let west = Number(raw[2]);
  let east = Number(raw[3]);
  if (
    !Number.isFinite(south) ||
    !Number.isFinite(north) ||
    !Number.isFinite(west) ||
    !Number.isFinite(east)
  )
    return null;
  if (north < south) [south, north] = [north, south];
  if (east < west) [west, east] = [east, west];
  if (north - south < MIN_BBOX_SPAN_DEG) {
    const mid = (south + north) / 2;
    south = Math.max(-89.9, mid - MIN_BBOX_SPAN_DEG / 2);
    north = Math.min(89.9, mid + MIN_BBOX_SPAN_DEG / 2);
  }
  if (east - west < MIN_BBOX_SPAN_DEG) {
    const mid = (west + east) / 2;
    west = Math.max(-179.9, mid - MIN_BBOX_SPAN_DEG / 2);
    east = Math.min(179.9, mid + MIN_BBOX_SPAN_DEG / 2);
  }
  return {
    type: "Polygon",
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
  };
}

export async function searchBoundaries(
  query: string,
  fetchFn: FetchLike = fetch,
  opts: SearchBoundaryOptions = {}
): Promise<BoundaryCandidate[]> {
  const q = query.trim();
  if (q.length < 2) throw new Error("Type at least two letters of a place name");
  const cc = opts.countryCode?.trim();
  const ccParam =
    cc && /^[A-Za-z]{2}$/.test(cc) ? `&countrycodes=${encodeURIComponent(cc.toLowerCase())}` : "";
  const url =
    "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&polygon_geojson=1" +
    `&polygon_threshold=0.002${ccParam}&q=${encodeURIComponent(q)}`;
  const res = await fetchFn(url, {
    headers: { "User-Agent": "MapPulse-desktop/1.0", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status}). Try again in a moment.`);
  const rows = (await res.json()) as NominatimRow[];
  if (!Array.isArray(rows)) throw new Error("Place search returned something unexpected");

  const out: BoundaryCandidate[] = [];
  for (const row of rows) {
    const type = (row.geojson as { type?: string } | undefined)?.type;
    if (type !== "Polygon" && type !== "MultiPolygon") continue;
    try {
      const area = simplifyArea(parseArea(row.geojson), OUTLINE_TOLERANCE_KM);
      out.push({
        label: row.display_name ?? q,
        kind: [row.class, row.type].filter(Boolean).join(" / "),
        geojson: areaToGeoJson(area),
        bounds: areaBounds(area),
        areaKm2: Math.round(areaSizeKm2(area)),
      });
    } catch {
      /* skip an outline we cannot read */
    }
  }

  if (out.length === 0 && opts.allowBboxFallback) {
    for (const row of rows) {
      const poly = polygonFromBbox(row.boundingbox);
      if (!poly) continue;
      try {
        const area = parseArea(poly);
        out.push({
          label: row.display_name ?? q,
          kind: [row.class, row.type].filter(Boolean).join(" / ") || "area",
          geojson: areaToGeoJson(area),
          bounds: areaBounds(area),
          areaKm2: Math.round(areaSizeKm2(area)),
        });
        break;
      } catch {
        /* skip */
      }
    }
  }

  return out;
}

const cityCache = new Map<string, string[]>();

/**
 * Fetch the list of cities/towns inside a state/province (cached per state).
 * Returns [] if the lookup fails so users can still type any city name manually.
 */
export async function listCitiesInState(
  countryName: string,
  stateName: string,
  fetchFn: FetchLike = fetch
): Promise<string[]> {
  const country = countryName.trim();
  const state = stateName.trim();
  if (!country || !state) return [];
  const key = `${country.toLowerCase()}::${state.toLowerCase()}`;
  const cached = cityCache.get(key);
  if (cached) return cached;

  try {
    const res = await fetchFn("https://countriesnow.space/api/v0.1/countries/state/cities", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ country, state }),
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as { error?: boolean; data?: unknown };
    if (!payload || payload.error || !Array.isArray(payload.data)) return [];
    const cities = Array.from(
      new Set(payload.data.map((c) => String(c).trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));
    if (cities.length > 0) cityCache.set(key, cities);
    return cities;
  } catch {
    return [];
  }
}
