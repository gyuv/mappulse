import { describe, expect, it } from "vitest";
import {
  areaBounds,
  areaSizeKm2,
  coverWithCircles,
  distanceToAreaKm,
  parseArea,
  pointInArea,
  simplifyArea,
} from "./geometry";

/** A lon/lat rectangle as a GeoJSON polygon. */
const rect = (w: number, s: number, e: number, n: number) => ({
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

describe("parseArea", () => {
  it("reads Polygon, MultiPolygon, Feature and FeatureCollection", () => {
    const p = rect(0, 0, 1, 1);
    expect(parseArea(p).polygons).toHaveLength(1);
    expect(
      parseArea({ type: "MultiPolygon", coordinates: [p.coordinates, p.coordinates] }).polygons
    ).toHaveLength(2);
    expect(parseArea({ type: "Feature", geometry: p, properties: {} }).polygons).toHaveLength(1);
    expect(
      parseArea({ type: "FeatureCollection", features: [{ type: "Feature", geometry: p }] })
        .polygons
    ).toHaveLength(1);
  });

  it("accepts a JSON string", () => {
    expect(parseArea(JSON.stringify(rect(0, 0, 1, 1))).polygons).toHaveLength(1);
  });

  it("closes a ring that is left open", () => {
    const open = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ],
      ],
    };
    const ring = parseArea(open).polygons[0]![0]!;
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it("rejects what is not an area", () => {
    expect(() => parseArea("{nope")).toThrow(/valid JSON/);
    expect(() => parseArea({ type: "Point", coordinates: [0, 0] })).toThrow(
      /Polygon and MultiPolygon/
    );
    expect(() => parseArea(null)).toThrow(/GeoJSON/);
    expect(() => parseArea({ type: "Polygon", coordinates: [] })).toThrow(/empty/);
    expect(() =>
      parseArea({
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 1],
          ],
        ],
      })
    ).toThrow(/4\+ points/);
    expect(() => parseArea(rect(0, 95, 1, 99))).toThrow(/latitude/);
    expect(() => parseArea(rect(190, 0, 195, 1))).toThrow(/longitude/);
    expect(() => parseArea({ type: "FeatureCollection", features: [] })).toThrow(/no polygons/);
  });
});

describe("pointInArea", () => {
  const donut = parseArea({
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
      [
        [4, 4],
        [6, 4],
        [6, 6],
        [4, 6],
        [4, 4],
      ],
    ],
  });
  it("is true inside, false outside, and false inside a hole", () => {
    expect(pointInArea(donut, 2, 2)).toBe(true);
    expect(pointInArea(donut, 5, 5)).toBe(false);
    expect(pointInArea(donut, 20, 20)).toBe(false);
  });
});

describe("distanceToAreaKm", () => {
  const square = parseArea(rect(0, 0, 1, 1));
  it("is 0 inside and grows outside", () => {
    expect(distanceToAreaKm(square, 0.5, 0.5)).toBe(0);
    const d = distanceToAreaKm(square, 0.5, 1.1); // 0.1° east of the edge, at 0.5°N
    expect(d).toBeGreaterThan(10);
    expect(d).toBeLessThan(12.5);
  });
});

describe("areaSizeKm2 and areaBounds", () => {
  it("measures a small square near the equator", () => {
    const sq = parseArea(rect(0, 0, 0.1, 0.1));
    expect(areaSizeKm2(sq)).toBeGreaterThan(120);
    expect(areaSizeKm2(sq)).toBeLessThan(128);
    expect(areaBounds(sq)).toEqual({ minLat: 0, maxLat: 0.1, minLon: 0, maxLon: 0.1 });
  });
  it("subtracts holes", () => {
    const whole = parseArea(rect(0, 0, 1, 1));
    const holed = parseArea({
      type: "Polygon",
      coordinates: [
        rect(0, 0, 1, 1).coordinates[0],
        [
          [0.25, 0.25],
          [0.75, 0.25],
          [0.75, 0.75],
          [0.25, 0.75],
          [0.25, 0.25],
        ],
      ],
    });
    expect(areaSizeKm2(holed)).toBeLessThan(areaSizeKm2(whole) * 0.8);
  });
});

describe("coverWithCircles", () => {
  it("covers every point of the area with no gaps", () => {
    const area = parseArea(rect(46.5, 24.5, 47.0, 25.0));
    const R = 8;
    const centres = coverWithCircles(area, R);
    expect(centres.length).toBeGreaterThan(5);
    const kmLat = 111.32;
    for (let lat = 24.5; lat <= 25.0; lat += 0.02)
      for (let lon = 46.5; lon <= 47.0; lon += 0.02) {
        const nearest = Math.min(
          ...centres.map((c) =>
            Math.hypot(
              (c.lat - lat) * kmLat,
              (c.lon - lon) * kmLat * Math.cos((lat * Math.PI) / 180)
            )
          )
        );
        expect(nearest).toBeLessThanOrEqual(R + 0.05);
      }
  });

  it("keeps only circles that touch the area, centre-out", () => {
    const area = parseArea(rect(0, 0, 0.2, 0.2));
    const centres = coverWithCircles(area, 5);
    for (const c of centres) expect(distanceToAreaKm(area, c.lat, c.lon)).toBeLessThanOrEqual(5);
    const mid = { lat: 0.1, lon: 0.1 };
    const d = (c: { lat: number; lon: number }) => Math.hypot(c.lat - mid.lat, c.lon - mid.lon);
    expect(d(centres[0]!)).toBeLessThanOrEqual(d(centres[centres.length - 1]!));
  });

  it("needs fewer circles when they are bigger, and never zero for a real area", () => {
    const area = parseArea(rect(46.5, 24.5, 47.0, 25.0));
    expect(coverWithCircles(area, 4).length).toBeGreaterThan(coverWithCircles(area, 12).length);
    expect(coverWithCircles(area, 50).length).toBeGreaterThan(0);
  });

  it("rejects a radius that is not positive", () => {
    expect(() => coverWithCircles(parseArea(rect(0, 0, 1, 1)), 0)).toThrow();
  });
});

describe("simplifyArea", () => {
  it("drops points that barely change the outline and keeps the corners", () => {
    const wiggly = parseArea({
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [0.25, 0.00001],
          [0.5, 0],
          [0.75, 0.00001],
          [1, 0],
          [1, 1],
          [0, 1],
          [0, 0],
        ],
      ],
    });
    const out = simplifyArea(wiggly, 0.1);
    expect(out.polygons[0]![0]!.length).toBeLessThan(wiggly.polygons[0]![0]!.length);
    expect(pointInArea(out, 0.5, 0.5)).toBe(true);
  });
});
