/**
 * Leaflet paints tiles, circles and pins on canvas, so it needs concrete
 * colour values. Read them from the theme tokens (never literals) and re-read
 * when the colourway flips between platform and night.
 *
 * The names say what a mark means, not what hue it happens to be: accent is
 * the live/selected mark, warn is paused-or-degraded. Both themes paint those
 * states blue and orange, so the map recolours itself with the rest of the UI.
 */
import { useMemo } from "react";
import { useTheme } from "@/hooks/use-theme";

export interface MapPalette {
  ink: string;
  paper: string;
  rule: string;
  muted: string;
  accent: string;
  warn: string;
  error: string;
}

function read(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function useMapPalette(): MapPalette {
  const { theme } = useTheme();
  return useMemo(
    () => ({
      ink: read("--color-ink"),
      paper: read("--color-paper-3"),
      rule: read("--color-rule"),
      muted: read("--color-muted"),
      accent: read("--color-accent"),
      warn: read("--color-accent-2"),
      error: read("--color-error"),
    }),
    // The values live in CSS; the colourway (theme) is what changes them.
    [theme]
  );
}
