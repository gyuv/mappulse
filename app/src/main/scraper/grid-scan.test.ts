import { describe, expect, it } from "vitest";
import type { RawResponse, SearchTransport } from "./cell-search";
import { BlockedError, GridScanner } from "./grid-scan";
import type { Entry } from "./entry";
import { ScanStore } from "../store/scan-store";
import type { TileLog } from "./tile-log";

let nativeAvailable = true;
try {
  new ScanStore(":memory:").close();
} catch {
  nativeAvailable = false;
}

const CENTER = { lat: 25.2, lon: 55.27 };

/** A search body with `n` businesses scattered around (lat, lon). */
function body(lat: number, lon: number, n: number, seed: string): string {
  const items: unknown[] = [null];
  for (let i = 0; i < n; i++) {
    const b: unknown[] = new Array(15).fill(null);
    b[9] = [null, null, lat + (i % 10) * 0.0001, lon + Math.floor(i / 10) * 0.0001];
    b[10] = `0x${seed}:0x${i.toString(16)}`;
    b[11] = `Biz ${seed}-${i}`;
    const item: unknown[] = new Array(15).fill(null);
    item[14] = b;
    items.push(item);
  }
  return ")]}'\n" + JSON.stringify([[null, items]]);
}

function parse(url: string) {
  const u = decodeURIComponent(url);
  return {
    lon: Number(/!2d(-?[\d.]+)/.exec(u)![1]),
    lat: Number(/!3d(-?[\d.]+)/.exec(u)![1]),
    zoom: Number(/!4f([\d.]+)/.exec(u)![1]),
  };
}

/** Fake Google: `respond` decides each search's response from its position. */
function fakeTransport(
  respond: (q: { lat: number; lon: number; zoom: number; call: number }) => RawResponse
) {
  let call = 0;
  const t: SearchTransport & { calls: number } = {
    kind: "api",
    calls: 0,
    warmUp: async () => {},
    get: async (url) => {
      t.calls++;
      return respond({ ...parse(url), call: call++ });
    },
  };
  return t;
}

const noopLog = { append: () => {}, flush: async () => {} } as unknown as TileLog;

function scanner(
  store: ScanStore,
  transport: SearchTransport,
  extra: { signal?: AbortSignal; radiusM?: number; userZoom?: number } = {}
) {
  const found: Entry[] = [];
  const s = new GridScanner({
    jobId: "job",
    keyword: "dentist",
    ...CENTER,
    radiusM: extra.radiusM ?? 600,
    userZoom: extra.userZoom ?? 15,
    hl: "en",
    transport,
    store,
    tileLog: noopLog,
    signal: extra.signal ?? new AbortController().signal,
    deadline: Date.now() + 60_000,
    emit: () => {},
    blockCooldownMs: 1,
    addPlace: (e) => store.addPlace("job", "dentist", e),
    onNewPlaces: (es) => found.push(...es),
    pace: async () => {},
  });
  return { s, found };
}

describe.skipIf(!nativeAvailable)("GridScanner", () => {
  it("scans every tile once, dedupes overlapping results, and finishes the plan", async () => {
    const store = new ScanStore(":memory:");
    // Every tile returns the same 5 businesses near the centre (overlap).
    const t = fakeTransport(() => ({ status: 200, body: body(CENTER.lat, CENTER.lon, 5, "aa") }));
    const { s, found } = scanner(store, t);
    const res = await s.run();
    const tiles = store.tiles("job", "dentist");
    expect(res.finished).toBe(true);
    expect(t.calls).toBe(tiles.length);
    expect(found).toHaveLength(5);
    expect(store.getPlan("job", "dentist")?.state).toBe("done");
    // A finished keyword is not searched again.
    const again = await scanner(store, t).s.run();
    expect(again.searches).toBe(0);
  });

  it("resumes after an interruption without rescanning finished tiles", async () => {
    const store = new ScanStore(":memory:");
    const ctl = new AbortController();
    let seen = 0;
    const t1 = fakeTransport(({ call }) => {
      if (++seen === 3) ctl.abort("pause");
      return { status: 200, body: body(CENTER.lat, CENTER.lon, 2, `t${call}`) };
    });
    const first = await scanner(store, t1, { signal: ctl.signal }).s.run();
    expect(first.finished).toBe(false);
    const total = store.tiles("job", "dentist").length;
    const doneBefore = store.tiles("job", "dentist").filter((x) => x.status === "ok").length;
    // The 3rd search was in flight when Pause hit: it is cancelled and stays queued.
    expect(doneBefore).toBe(2);

    const t2 = fakeTransport(({ call }) => ({
      status: 200,
      body: body(CENTER.lat, CENTER.lon, 2, `r${call}`),
    }));
    const second = await scanner(store, t2).s.run();
    expect(second.finished).toBe(true);
    expect(t2.calls).toBe(total - doneBefore);
    expect(store.tiles("job", "dentist").every((x) => x.status === "ok")).toBe(true);
  });

  it("throws BlockedError when the first tiles are all blocked", async () => {
    const store = new ScanStore(":memory:");
    // Retry-After: 0 keeps searchCell's 429 retries instant.
    const t = fakeTransport(() => ({ status: 429, body: "", retryAfterSec: 0 }));
    await expect(scanner(store, t, { radiusM: 2000 }).s.run()).rejects.toBeInstanceOf(BlockedError);
    // Blocked tiles stay retryable.
    expect(store.tiles("job", "dentist").some((x) => x.status === "rate_limited")).toBe(true);
  });

  it("re-plans one zoom finer when the first tiles all saturate", async () => {
    const store = new ScanStore(":memory:");
    const zooms = new Set<number>();
    const t = fakeTransport(({ lat, lon, zoom, call }) => {
      zooms.add(zoom);
      // Saturate at the coarse zoom only.
      return { status: 200, body: body(lat, lon, zoom <= 16 ? 100 : 3, `z${zoom}c${call}`) };
    });
    const { s } = scanner(store, t, { radiusM: 1500 });
    await s.run();
    expect(store.getPlan("job", "dentist")).toMatchObject({ gridZoom: 17, zoomBump: 1 });
    expect([...zooms].sort()).toEqual([16, 17]);
  });

  it("splits saturated tiles into children and resumes an interrupted refine", async () => {
    const store = new ScanStore(":memory:");
    const ctl = new AbortController();
    let refineCalls = 0;
    const respond = ({
      lat,
      lon,
      zoom,
      call,
    }: {
      lat: number;
      lon: number;
      zoom: number;
      call: number;
    }) => {
      // Only the centre tile saturates, at the base zoom (z17 → no replan: first 4 not all saturated).
      const isCentre =
        Math.abs(lat - CENTER.lat) < 0.002 && Math.abs(lon - CENTER.lon) < 0.002 && zoom === 17;
      if (zoom > 17 && ++refineCalls === 2) ctl.abort("pause");
      return { status: 200, body: body(lat, lon, isCentre ? 100 : 1, `c${call}z${zoom}`) };
    };
    const first = await scanner(store, fakeTransport(respond), {
      signal: ctl.signal,
      userZoom: 16,
      radiusM: 500,
    }).s.run();
    expect(first.finished).toBe(false);
    const children = () => store.tiles("job", "dentist").filter((x) => x.phase === "refine");
    expect(children()).toHaveLength(4);
    expect(children().filter((c) => c.status === "ok").length).toBeLessThan(4);

    const second = await scanner(store, fakeTransport(respond), {
      userZoom: 16,
      radiusM: 500,
    }).s.run();
    expect(second.finished).toBe(true);
    expect(children()).toHaveLength(4);
    expect(children().every((c) => c.status === "ok" && c.zoom === 18)).toBe(true);
  });

  it("does not refine a capped tile whose results lie outside it (Google pads with nearby places)", async () => {
    const store = new ScanStore(":memory:");
    // Every search returns 100 places — all ~1.5 km away from the tile.
    const t = fakeTransport(({ lat, lon, call }) => ({
      status: 200,
      body: body(lat + 0.014, lon + 0.014, 100, `far${call}`),
    }));
    const res = await scanner(store, t, { userZoom: 16, radiusM: 500 }).s.run();
    expect(res.finished).toBe(true);
    expect(store.tiles("job", "dentist").filter((x) => x.phase === "refine")).toHaveLength(0);
    expect(store.getPlan("job", "dentist")?.zoomBump).toBe(0);
  });
});
