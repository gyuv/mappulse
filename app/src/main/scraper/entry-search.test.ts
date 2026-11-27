import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { classifySearchResponse } from "./cell-search";
import { cidFromDataId } from "./entry";

// Trimmed real response (2 businesses) captured 2026-11-27 for "dentist", Dubai.
const body = fs.readFileSync(path.join(__dirname, "__fixtures__/search-dentist-dubai.txt"), "utf8");

describe("search response → full place details", () => {
  const { outcome, entries } = classifySearchResponse({ status: 200, body });

  it("parses every business", () => {
    expect(outcome).toBe("ok");
    expect(entries).toHaveLength(2);
  });

  it("carries the lead fields the place page used to provide", () => {
    const e = entries[0]!;
    expect(e.title).toBeTruthy();
    expect(e.phone).toMatch(/^\+?\d{6,}/);
    expect(e.webSite).toMatch(/^https?:\/\//);
    expect(e.address.length).toBeGreaterThan(10);
    expect(e.reviewRating).toBeGreaterThan(0);
    expect(e.reviewCount).toBeGreaterThan(0);
    expect(e.categories.length).toBeGreaterThan(0);
    expect(e.latitude).toBeCloseTo(25.2, 0);
    expect(e.placeId).toMatch(/^ChIJ/);
    expect(e.dataId).toMatch(/^0x[0-9a-f]+:0x[0-9a-f]+$/);
    expect(e.cid).toBe(cidFromDataId(e.dataId));
    expect(e.link).toContain(e.cid);
    expect(e.openHours && Object.keys(e.openHours).length).toBeGreaterThan(0);
  });
});

describe("cidFromDataId", () => {
  it("converts the second half of the feature id to decimal", () => {
    expect(cidFromDataId("0x3e5f4289ad209c1d:0x819e6c4a6f562008")).toBe("9340021744164282376");
    expect(cidFromDataId("garbage")).toBe("");
  });
});
