/**
 * GridOverlay — previews the exact tiles the engine will search.
 *
 * Uses the engine's own planner (main/scraper/grid.ts → planBaseTiles), so
 * the preview can never drift from reality, and draws on a shared canvas
 * renderer so thousands of tiles stay smooth.
 */
import L from "leaflet";
import { useMemo } from "react";
import { Rectangle } from "react-leaflet";
import { useMapPalette } from "@/lib/map-palette";
import { planBaseTiles, type TilePlan } from "../../main/scraper/grid";

const KM_PER_DEGREE_LAT = 111.32;

interface GridOverlayProps {
  lat: number;
  lon: number;
  radius: number;
  zoom: number;
  visible: boolean;
}

export function usePlan(lat: number, lon: number, radius: number, zoom: number): TilePlan {
  return useMemo(() => planBaseTiles(lat, lon, radius, zoom), [lat, lon, radius, zoom]);
}

export function GridOverlay({ lat, lon, radius, zoom, visible }: GridOverlayProps) {
  const plan = usePlan(lat, lon, radius, zoom);
  const renderer = useMemo(() => L.canvas({ padding: 0.5 }), []);
  const palette = useMapPalette();

  if (!visible || plan.cells.length === 0) return null;

  const halfLat = plan.cellSizeKm / KM_PER_DEGREE_LAT / 2;
  return (
    <>
      {plan.cells.map((cell, i) => {
        const halfLon =
          plan.cellSizeKm / (KM_PER_DEGREE_LAT * Math.cos((cell.lat * Math.PI) / 180)) / 2;
        return (
          <Rectangle
            key={i}
            renderer={renderer}
            interactive={false}
            bounds={[
              [cell.lat - halfLat, cell.lon - halfLon],
              [cell.lat + halfLat, cell.lon + halfLon],
            ]}
            pathOptions={{
              color: palette.muted,
              weight: 1,
              opacity: 0.5,
              fillColor: palette.accent,
              fillOpacity: 0.04,
            }}
          />
        );
      })}
    </>
  );
}

/** Number of base tiles the engine will search (per keyword). */
export function computeGridCellCount(
  lat: number,
  lon: number,
  radius: number,
  zoom: number
): number {
  return planBaseTiles(lat, lon, radius, zoom).cells.length;
}
