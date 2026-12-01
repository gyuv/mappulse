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
  init?: { headers?: Record<string, string> }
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
}

const OUTLINE_TOLERANCE_KM = 0.1;

export async function searchBoundaries(
  query: string,
  fetchFn: FetchLike = fetch
): Promise<BoundaryCandidate[]> {
  const q = query.trim();
  if (q.length < 2) throw new Error("Type at least two letters of a place name");
  const url =
    "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&polygon_geojson=1" +
    `&polygon_threshold=0.002&q=${encodeURIComponent(q)}`;
  const res = await fetchFn(url, {
    headers: { "User-Agent": "GoogleMapsLeadsScraper-desktop/1.0", Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Place search failed (HTTP ${res.status}). Try again in a moment.`);
  const rows = (await res.json()) as NominatimRow[];
  if (!Array.isArray(rows)) throw new Error("Place search returned something unexpected");

  const out: BoundaryCandidate[] = [];
  for (const row of rows) {
    // Only places that have an outline: a street or a shop comes back as a point.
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
  return out;
}
