import { describe, expect, it } from "vitest";
import {
  BLOCK_OUTCOMES,
  classifySearchResponse,
  searchCell,
  type SearchTransport,
} from "./cell-search";
import {
  boundingBoxFromCenter,
  cellSizeKmForZoom,
  clipAndOrderCells,
  distanceKm,
  generateCells,
} from "./grid";
import { summarizeTiles, type TileLogRecord } from "./tile-log";

function business(title: string): unknown[] {
  const b: unknown[] = new Array(15).fill(null);
  b[0] = `id-${title}`;
  b[10] = `0x1:0x${title.length}`;
  b[11] = title;
  b[9] = [null, null, 25.08, 55.14];
  return b;
}
function searchBody(titles: string[]): string {
  const items: unknown[] = [
    null,
    ...titles.map((t) => {
      const a: unknown[] = new Array(15).fill(null);
      a[14] = business(t);
      return a;
    }),
  ];
  return ")]}'\n" + JSON.stringify([[null, items]]);
}

describe("classifySearchResponse", () => {
  it("parses results as ok", () => {
    const r = classifySearchResponse({ status: 200, body: searchBody(["A", "Bb"]) });
    expect(r.outcome).toBe("ok");
    expect(r.entries.map((e) => e.title)).toEqual(["A", "Bb"]);
  });

  it("treats a structurally valid empty list as empty, not an error", () => {
    expect(classifySearchResponse({ status: 200, body: searchBody([]) }).outcome).toBe("empty");
  });

  it("detects rate limiting", () => {
    expect(classifySearchResponse({ status: 429, body: "" }).outcome).toBe("rate_limited");
    expect(classifySearchResponse({ status: 503, body: "" }).outcome).toBe("rate_limited");
  });

  it("detects captcha by redirect URL and by body", () => {
    expect(
      classifySearchResponse({ status: 200, body: "", url: "https://www.google.com/sorry/index?x" })
        .outcome
    ).toBe("captcha");
    expect(
      classifySearchResponse({
        status: 200,
        body: "<html>Our systems have detected unusual traffic</html>",
      }).outcome
    ).toBe("captcha");
  });

  it("detects consent walls separately from blocks", () => {
    const r = classifySearchResponse({
      status: 200,
      body: '<!doctype html><form action="https://consent.google.com/save">',
    });
    expect(r.outcome).toBe("consent");
    expect(BLOCK_OUTCOMES.has(r.outcome)).toBe(false);
  });

  it("flags other HTML and unparseable payloads", () => {
    expect(classifySearchResponse({ status: 200, body: "<!DOCTYPE html><p>hi</p>" }).outcome).toBe(
      "html"
    );
    expect(classifySearchResponse({ status: 200, body: ")]}'\n{not json" }).outcome).toBe(
      "parse_error"
    );
    expect(classifySearchResponse({ status: 404, body: "nope" }).outcome).toBe("http_error");
  });
});

describe("searchCell retry policy", () => {
  const transport = (
    responses: Array<{ status: number; body: string }>
  ): SearchTransport & { calls: number } => {
    const t = {
      kind: "api" as const,
      calls: 0,
      warmUp: async () => {},
      get: async () => responses[Math.min(t.calls++, responses.length - 1)]!,
    };
    return t;
  };
  const base = { keyword: "x", lat: 25, lon: 55, zoom: 16, hl: "en" };

  it("does not retry an empty cell", async () => {
    const t = transport([{ status: 200, body: searchBody([]) }]);
    const r = await searchCell(t, base);
    expect(r.outcome).toBe("empty");
    expect(t.calls).toBe(1);
  });

  it("does not retry a parse error", async () => {
    const t = transport([{ status: 200, body: ")]}'\n{bad" }]);
    const r = await searchCell(t, base);
    expect(r.outcome).toBe("parse_error");
    expect(t.calls).toBe(1);
  });

  it("re-warms once on consent and then succeeds", async () => {
    const t = transport([
      { status: 200, body: '<html><form action="https://consent.google.com/s">' },
      { status: 200, body: searchBody(["A"]) },
    ]);
    const r = await searchCell(t, base);
    expect(r.outcome).toBe("ok");
    expect(r.attempts.map((a) => a.outcome)).toEqual(["consent", "ok"]);
  });

  it("stops promptly when cancelled during a cooldown", async () => {
    const ctl = new AbortController();
    const t = transport([{ status: 200, body: "<html>unusual traffic</html>" }]);
    const started = Date.now();
    setTimeout(() => ctl.abort(), 30);
    const r = await searchCell(t, { ...base, signal: ctl.signal, blockCooldownMs: 60_000 });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.outcome).toBe("cancelled");
  });
});

describe("clipAndOrderCells", () => {
  it("drops bbox corners outside the circle and orders centre-out", () => {
    const lat = 25.08,
      lon = 55.14,
      radius = 3000;
    const size = cellSizeKmForZoom(lat, 16);
    const all = generateCells(boundingBoxFromCenter(lat, lon, radius), size);
    const kept = clipAndOrderCells(all, lat, lon, radius, size);
    expect(kept.length).toBeLessThan(all.length);
    expect(kept.length).toBeGreaterThan(all.length * 0.7);
    const d = kept.map((c) => distanceKm(lat, lon, c.lat, c.lon));
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeGreaterThanOrEqual(d[i - 1]!);
    expect(Math.max(...d)).toBeLessThanOrEqual(radius / 1000 + size);
  });
});

describe("summarizeTiles", () => {
  it("counts outcomes and finds the first block", () => {
    const rec = (outcome: TileLogRecord["outcome"], bytes: number): TileLogRecord => ({
      ts: "",
      jobId: "j",
      keyword: "k",
      tile: 0,
      phase: "base",
      depth: 0,
      lat: 0,
      lon: 0,
      zoom: 16,
      transport: "api",
      outcome,
      results: 0,
      newResults: 0,
      attempts: [{ attempt: 1, outcome, status: 200, bytes, latencyMs: 100, results: 0 }],
    });
    const s = summarizeTiles(
      [rec("ok", 10), rec("empty", 5), rec("rate_limited", 1)],
      BLOCK_OUTCOMES
    );
    expect(s.byOutcome).toEqual({ ok: 1, empty: 1, rate_limited: 1 });
    expect(s.firstBlockAtTile).toBe(3);
    expect(s.bytes).toBe(16);
  });
});

describe("planBaseTiles", () => {
  it("caps tile count and reports the enlarged tile size", async () => {
    const { planBaseTiles, MAX_BASE_CELLS, cellSizeKmForZoom } = await import("./grid");
    const plan = planBaseTiles(25.2, 55.27, 40_000, 15);
    expect(plan.gridZoom).toBe(16);
    expect(plan.cells.length).toBeLessThanOrEqual(MAX_BASE_CELLS);
    expect(plan.cellSizeKm).toBeGreaterThan(cellSizeKmForZoom(25.2, 16));
  });

  it("keeps the natural tile size for small areas", async () => {
    const { planBaseTiles, cellSizeKmForZoom } = await import("./grid");
    const plan = planBaseTiles(25.2, 55.27, 1500, 17);
    expect(plan.gridZoom).toBe(18);
    expect(plan.cellSizeKm).toBeCloseTo(cellSizeKmForZoom(25.2, 18));
  });
});

describe("densityReplan", () => {
  it("bumps the zoom when every probe tile saturated", async () => {
    const { densityReplan, planBaseTiles, DENSITY_PROBE_TILES } = await import("./grid");
    const plan = planBaseTiles(25.2, 55.27, 2000, 15); // z16
    const finer = densityReplan(plan, 25.2, 55.27, 2000, 15, 0, DENSITY_PROBE_TILES);
    expect(finer?.gridZoom).toBe(17);
    expect(finer!.cells.length).toBeGreaterThan(plan.cells.length);
  });

  it("does nothing unless all probe tiles saturated", async () => {
    const { densityReplan, planBaseTiles, DENSITY_PROBE_TILES } = await import("./grid");
    const plan = planBaseTiles(25.2, 55.27, 2000, 15);
    expect(densityReplan(plan, 25.2, 55.27, 2000, 15, 0, DENSITY_PROBE_TILES - 1)).toBeNull();
  });

  it("stops at the bump limit and at max zoom", async () => {
    const { densityReplan, planBaseTiles, DENSITY_PROBE_TILES } = await import("./grid");
    expect(
      densityReplan(
        planBaseTiles(25.2, 55.27, 2000, 15),
        25.2,
        55.27,
        2000,
        15,
        2,
        DENSITY_PROBE_TILES
      )
    ).toBeNull();
    expect(
      densityReplan(
        planBaseTiles(25.2, 55.27, 2000, 17),
        25.2,
        55.27,
        2000,
        17,
        0,
        DENSITY_PROBE_TILES
      )
    ).toBeNull();
  });

  it("skips the bump when the cap would keep tiles coarse", async () => {
    const { densityReplan, planBaseTiles, DENSITY_PROBE_TILES } = await import("./grid");
    const plan = planBaseTiles(25.2, 55.27, 50_000, 15); // already capped
    expect(densityReplan(plan, 25.2, 55.27, 50_000, 15, 0, DENSITY_PROBE_TILES)).toBeNull();
  });
});

describe("searchCell cancellation", () => {
  it("returns 'cancelled' immediately when aborted mid-request", async () => {
    const { searchCell } = await import("./cell-search");
    const ctl = new AbortController();
    const slow = {
      kind: "api" as const,
      warmUp: async () => {},
      get: () => new Promise<never>(() => {}), // never answers
    };
    const t0 = Date.now();
    setTimeout(() => ctl.abort(), 20);
    const r = await searchCell(slow, {
      keyword: "x",
      lat: 1,
      lon: 1,
      zoom: 16,
      hl: "en",
      signal: ctl.signal,
    });
    expect(r.outcome).toBe("cancelled");
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
