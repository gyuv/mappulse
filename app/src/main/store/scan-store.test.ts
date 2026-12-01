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

  it("finds a place another job already enriched, and nothing for unfinished or unrelated ones", () => {
    const s = new ScanStore(":memory:");
    const a = entry("a", { emails: ["hi@a.ae"], webSite: "https://a.ae" });
    s.addPlace("chunk1", "k", a);
    // Found but not enriched yet: not reusable.
    expect(s.enrichedElsewhere(placeKey(a), ["chunk1"])).toBeNull();
    s.completePlace("chunk1", a);

    expect(s.enrichedElsewhere(placeKey(a), ["chunk1"])?.emails).toEqual(["hi@a.ae"]);
    expect(s.enrichedElsewhere(placeKey(a), ["chunk1", "chunk3"])?.title).toBe("Place a");
    expect(s.enrichedElsewhere(placeKey(a), ["chunk2"])).toBeNull(); // another job only
    expect(s.enrichedElsewhere(placeKey(a), [])).toBeNull();
    expect(s.enrichedElsewhere("no-such-place", ["chunk1"])).toBeNull();
  });

  it("reports coverage: finished, unfinished, and full tiles that were never split", () => {
    const s = new ScanStore(":memory:");
    s.savePlan("j", { keyword: "k", gridZoom: 16, cellSizeKm: 1, zoomBump: 0, state: "base" }, [
      { lat: 1, lon: 1 },
      { lat: 2, lon: 2 },
      { lat: 3, lon: 3 },
      { lat: 4, lon: 4 },
    ]);
    const [t1, t2, t3, t4] = s.tiles("j", "k");
    // t1: full and split into a child (not a gap). t2: full, never split (a gap).
    // t3: finished and quiet. t4: blocked (unfinished).
    s.upsertTile("j", { ...t1!, status: "ok", results: 100, inTile: 60 });
    s.upsertTile("j", { ...t2!, status: "ok", results: 100, inTile: 60 });
    s.upsertTile("j", { ...t3!, status: "empty", results: 0 });
    s.upsertTile("j", { ...t4!, status: "rate_limited", httpStatus: 429 });
    s.upsertTile("j", {
      ...t1!,
      tile: 99,
      parent: t1!.tile,
      phase: "refine",
      status: "ok",
      results: 30,
      inTile: 30,
    });

    expect(s.coverage("j", 100, 20)).toEqual({
      tilesPlanned: 5,
      tilesFinished: 4,
      tilesUnfinished: 1,
      tilesAtCap: 1,
    });
    expect(s.coverage("nobody", 100, 20)).toEqual({
      tilesPlanned: 0,
      tilesFinished: 0,
      tilesUnfinished: 0,
      tilesAtCap: 0,
    });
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
