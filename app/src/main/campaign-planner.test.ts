import { describe, expect, it } from "vitest";
import {
  MAX_CHUNK_RADIUS_M,
  MIN_CHUNK_RADIUS_M,
  planChunks,
  radiusForTargetTiles,
} from "./campaign-planner";
import { parseArea } from "./scraper/geometry";
import { planBaseTiles } from "./scraper/grid";

const rect = (w: number, s: number, e: number, n: number) =>
  parseArea({
    type: "Polygon",
    coordinates: [
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
        [w, s],
      ],
    ],
  });

describe("radiusForTargetTiles", () => {
  it("finds a radius whose circle makes about the wanted number of tile searches", () => {
    for (const target of [100, 400, 1000]) {
      const r = radiusForTargetTiles(25, 15, target);
      const tiles = planBaseTiles(25, 0, r, 15).cells.length;
      expect(tiles).toBeLessThanOrEqual(target);
      expect(tiles).toBeGreaterThan(target * 0.9);
    }
  });
  it("is bigger for a bigger target and stays within the limits", () => {
    expect(radiusForTargetTiles(25, 15, 800)).toBeGreaterThan(radiusForTargetTiles(25, 15, 200));
    // Tiny target: about one tile, so a circle well under a kilometre.
    const tiny = radiusForTargetTiles(25, 15, 1);
    expect(tiny).toBeGreaterThanOrEqual(MIN_CHUNK_RADIUS_M);
    expect(tiny).toBeLessThan(1000);
    // Huge target: stops where the scan would start enlarging its tiles (about 17 km), never above the maximum.
    const huge = radiusForTargetTiles(25, 15, 1_000_000);
    expect(huge).toBeGreaterThan(14_000);
    expect(huge).toBeLessThanOrEqual(MAX_CHUNK_RADIUS_M);
    expect(planBaseTiles(25, 0, huge, 15).cellSizeKm).toBeCloseTo(0.78, 1);
  });
});

describe("planChunks", () => {
  it("covers an area with chunks of the chosen size and estimates the work", () => {
    const plan = planChunks(rect(46.6, 24.6, 46.9, 24.9), { targetTiles: 300 });
    expect(plan.tooMany).toBe(false);
    expect(plan.chunks.length).toBe(plan.chunkCount);
    expect(plan.chunkCount).toBeGreaterThan(1);
    expect(plan.chunks.every((c) => c.radius_m === plan.radiusM)).toBe(true);
    expect(new Set(plan.chunks.map((c) => c.label)).size).toBe(plan.chunkCount);
    expect(plan.totalTiles).toBeGreaterThan(plan.chunkCount * 100);
    expect(plan.estimatedMinutes).toBeGreaterThan(0);
    expect(plan.areaKm2).toBeGreaterThan(1000);
  });

  it("uses the strategy's zoom: a finer strategy needs more chunks", () => {
    const area = rect(46.6, 24.6, 46.8, 24.8);
    const standard = planChunks(area, { strategy: "standard", targetTiles: 300 });
    const deep = planChunks(area, { strategy: "deep", targetTiles: 300 });
    expect(deep.chunkCount).toBeGreaterThan(standard.chunkCount);
    expect(planChunks(area, { strategy: "nonsense" }).strategy).toBe("standard");
  });

  it("refuses to hand back chunks when there would be too many, and says why", () => {
    const plan = planChunks(rect(40, 20, 50, 30), { targetTiles: 300, maxChunks: 50 });
    expect(plan.tooMany).toBe(true);
    expect(plan.chunks).toEqual([]);
    expect(plan.chunkCount).toBeGreaterThan(50);
    expect(plan.warnings.join(" ")).toMatch(/chunks, more than the 50 allowed/);
  });

  it("warns about a scan that would run for more than a day", () => {
    const plan = planChunks(rect(46, 24, 48, 26), { targetTiles: 1500, maxChunks: 1000 });
    expect(plan.tooMany).toBe(false);
    expect(plan.warnings.join(" ")).toMatch(/more than a day/);
  });

  it("gives a single chunk for a small area", () => {
    const plan = planChunks(rect(46.67, 24.7, 46.69, 24.72), { targetTiles: 400 });
    expect(plan.chunkCount).toBe(1);
  });
});
