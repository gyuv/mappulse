import { describe, expect, it } from "vitest";
import { listCitiesInState, searchBoundaries } from "./geo-search";

const square = {
  type: "Polygon",
  coordinates: [
    [
      [46.6, 24.6],
      [46.9, 24.6],
      [46.9, 24.9],
      [46.6, 24.9],
      [46.6, 24.6],
    ],
  ],
};

const fakeFetch = (rows: unknown, ok = true, status = 200) =>
  (async (url: string) => {
    calls.push(url);
    return { ok, status, json: async () => rows };
  }) as Parameters<typeof searchBoundaries>[1];
const calls: string[] = [];

describe("searchBoundaries", () => {
  it("returns the places that have an outline, with size and bounds", async () => {
    const out = await searchBoundaries(
      "Riyadh",
      fakeFetch([
        {
          display_name: "Riyadh, Saudi Arabia",
          class: "boundary",
          type: "administrative",
          geojson: square,
        },
        {
          display_name: "Riyadh Park (a shop)",
          class: "shop",
          type: "mall",
          geojson: { type: "Point", coordinates: [46.7, 24.7] },
        },
        { display_name: "No outline at all" },
      ])
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      label: "Riyadh, Saudi Arabia",
      kind: "boundary / administrative",
      geojson: { type: "MultiPolygon" },
    });
    expect(out[0]!.areaKm2).toBeGreaterThan(900);
    expect(out[0]!.bounds.minLat).toBeCloseTo(24.6, 2);
  });

  it("asks for outlines and encodes the query", async () => {
    calls.length = 0;
    await searchBoundaries("Al Kharj & Hotat", fakeFetch([]));
    expect(calls[0]).toContain("polygon_geojson=1");
    expect(calls[0]).toContain("Al%20Kharj%20%26%20Hotat");
  });

  it("skips an outline it cannot read instead of failing", async () => {
    const out = await searchBoundaries(
      "x",
      fakeFetch([
        {
          display_name: "Broken",
          geojson: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [1, 1],
              ],
            ],
          },
        },
        { display_name: "Fine", geojson: square },
      ])
    ).catch((e: Error) => e);
    // a one-letter query is refused up front
    expect(out).toBeInstanceOf(Error);
    const ok = await searchBoundaries(
      "xx",
      fakeFetch([
        {
          display_name: "Broken",
          geojson: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [1, 1],
              ],
            ],
          },
        },
        { display_name: "Fine", geojson: square },
      ])
    );
    expect(ok.map((c) => c.label)).toEqual(["Fine"]);
  });

  it("explains a failed lookup", async () => {
    await expect(searchBoundaries("Riyadh", fakeFetch([], false, 503))).rejects.toThrow(/HTTP 503/);
    await expect(searchBoundaries("Riyadh", fakeFetch({ nope: 1 }))).rejects.toThrow(/unexpected/);
  });

  it("passes countrycodes and falls back to boundingbox when enabled", async () => {
    calls.length = 0;
    const out = await searchBoundaries(
      "Small Town",
      fakeFetch([
        {
          display_name: "Small Town, Tamil Nadu, India",
          class: "place",
          type: "town",
          geojson: { type: "Point", coordinates: [78.1, 11.1] },
          boundingbox: ["11.09", "11.11", "78.09", "78.11"],
        },
      ]),
      { countryCode: "IN", allowBboxFallback: true }
    );
    expect(calls[0]).toContain("countrycodes=in");
    expect(out).toHaveLength(1);
    expect(out[0]!.geojson.type).toBe("MultiPolygon");
    expect(out[0]!.areaKm2).toBeGreaterThan(0);
  });
});

describe("listCitiesInState", () => {
  it("returns sorted unique cities from the endpoint and falls back to [] on error", async () => {
    const okFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ error: false, data: ["Madurai", "Chennai", "Madurai"] }),
    })) as Parameters<typeof listCitiesInState>[2];
    expect(await listCitiesInState("India", "Tamil Nadu", okFetch)).toEqual(["Chennai", "Madurai"]);

    const failFetch = (async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    })) as Parameters<typeof listCitiesInState>[2];
    expect(await listCitiesInState("India", "UnknownState", failFetch)).toEqual([]);
  });
});
