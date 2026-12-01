import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { CampaignStore } from "./campaigns";

let nativeAvailable = true;
try {
  new CampaignStore(":memory:").close();
} catch {
  nativeAvailable = false;
}

describe.skipIf(!nativeAvailable)("CampaignStore", () => {
  const rec = (id: string, date: string) => ({
    id,
    name: `Campaign ${id}`,
    date,
    data: {
      keywords: ["IT company"],
      strategy: "standard",
      chunk_count: 3,
      area_geojson: { type: "MultiPolygon", coordinates: [] },
    },
  });

  it("stores, reads back, replaces and deletes a campaign", () => {
    const s = new CampaignStore(":memory:");
    expect(s.get("a")).toBeUndefined();
    s.put(rec("a", "2026-01-01T00:00:00Z"));
    expect(s.get("a")).toMatchObject({ name: "Campaign a", data: { chunk_count: 3 } });
    s.put({ ...rec("a", "2026-01-01T00:00:00Z"), name: "Renamed" });
    expect(s.get("a")!.name).toBe("Renamed");
    expect(s.all()).toHaveLength(1);
    s.delete("a");
    expect(s.get("a")).toBeUndefined();
  });

  it("lists newest first", () => {
    const s = new CampaignStore(":memory:");
    s.put(rec("old", "2026-01-01T00:00:00Z"));
    s.put(rec("new", "2026-06-01T00:00:00Z"));
    expect(s.all().map((c) => c.id)).toEqual(["new", "old"]);
  });

  it("survives a second connection to the same file", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "camp-")), "jobs.db");
    const a = new CampaignStore(file);
    a.put(rec("x", "2026-01-01T00:00:00Z"));
    const b = new CampaignStore(file);
    expect(b.get("x")?.id).toBe("x");
    a.close();
    b.close();
  });
});
