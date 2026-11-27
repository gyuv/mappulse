import { describe, expect, it } from "vitest";
import { emptyEntry, type Entry } from "../scraper/entry";
import { placeKey, ScanStore } from "./scan-store";

// Same native-ABI guard as reviews.test.ts; run with `npm run test:native`.
let nativeAvailable = true;
try {
  new ScanStore(":memory:").close();
} catch {
  nativeAvailable = false;
}

function entry(id: string, extra: Partial<Entry> = {}): Entry {
  return {
    ...emptyEntry(),
    dataId: `0x1:0x${id}`,
    title: `Place ${id}`,
    latitude: 25,
    longitude: 55,
    ...extra,
  };
}

describe.skipIf(!nativeAvailable)("ScanStore", () => {
  it("saves a plan with queued base tiles and replaces it on replan", () => {
    const s = new ScanStore(":memory:");
    s.savePlan("j", { keyword: "k", gridZoom: 16, cellSizeKm: 1, zoomBump: 0, state: "base" }, [
      { lat: 1, lon: 2 },
      { lat: 3, lon: 4 },
    ]);
    expect(s.tiles("j", "k").map((t) => [t.tile, t.status])).toEqual([
      [1, "queued"],
      [2, "queued"],
    ]);
    s.savePlan("j", { keyword: "k", gridZoom: 17, cellSizeKm: 0.5, zoomBump: 1, state: "base" }, [
      { lat: 1, lon: 2 },
    ]);
    expect(s.tiles("j", "k")).toHaveLength(1);
    expect(s.getPlan("j", "k")).toMatchObject({ gridZoom: 17, zoomBump: 1 });
  });

  it("records tile outcomes, accumulates attempts and requeues interrupted tiles", () => {
    const s = new ScanStore(":memory:");
    s.savePlan("j", { keyword: "k", gridZoom: 16, cellSizeKm: 1, zoomBump: 0, state: "base" }, [
      { lat: 1, lon: 2 },
    ]);
    const base = s.tiles("j", "k")[0]!;
    s.upsertTile("j", { ...base, status: "scanning", attempts: 0 });
    s.requeueInterruptedTiles("j");
    expect(s.tiles("j", "k")[0]!.status).toBe("queued");
    s.upsertTile("j", { ...base, status: "rate_limited", attempts: 2, httpStatus: 429 });
    s.upsertTile("j", { ...base, status: "ok", results: 40, newResults: 12, attempts: 1 });
    expect(s.tiles("j", "k")[0]).toMatchObject({ status: "ok", results: 40, attempts: 3 });
  });

  it("dedupes places and tracks stages", () => {
    const s = new ScanStore(":memory:");
    expect(s.addPlace("j", "k", entry("a"))).toBe(true);
    expect(s.addPlace("j", "k", entry("a"))).toBe(false);
    expect(s.addPlace("j", "k", entry("b", { phone: "+9714" }))).toBe(true);
    expect(s.pendingPlaces("j").map((p) => p.entry.title)).toEqual(["Place a", "Place b"]);

    s.completePlace("j", { ...entry("a"), emails: ["x@y.com"] });
    expect(s.pendingPlaces("j").map((p) => p.entry.title)).toEqual(["Place b"]);
    expect(s.summary("j")).toMatchObject({ places: 2, placesDone: 1, withEmail: 1, withPhone: 1 });
    expect(s.places("j").map((e) => e.title)).toEqual(["Place a", "Place b"]);
    expect(s.places("j", { limit: 1, offset: 1 }).map((e) => e.title)).toEqual(["Place b"]);
    expect(s.placeKeys("j")).toEqual(new Set([placeKey(entry("a")), placeKey(entry("b"))]));
  });

  it("isolates jobs and deletes all rows of a job", () => {
    const s = new ScanStore(":memory:");
    s.addPlace("j1", "k", entry("a"));
    s.addPlace("j2", "k", entry("a"));
    s.deleteJob("j1");
    expect(s.places("j1")).toEqual([]);
    expect(s.places("j2")).toHaveLength(1);
  });
});
