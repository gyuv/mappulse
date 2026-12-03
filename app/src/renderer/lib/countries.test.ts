import { describe, expect, it } from "vitest";
import { COUNTRIES, findCountryByCode, getStatesForCountry } from "./countries";

describe("COUNTRIES", () => {
  it("contains unique ISO codes and valid coordinates", () => {
    const codes = new Set<string>();
    for (const c of COUNTRIES) {
      expect(c.code).toMatch(/^[A-Z]{2}$/);
      expect(codes.has(c.code)).toBe(false);
      codes.add(c.code);
      expect(c.name.trim().length).toBeGreaterThan(1);
      expect(c.lat).toBeGreaterThanOrEqual(-90);
      expect(c.lat).toBeLessThanOrEqual(90);
      expect(c.lon).toBeGreaterThanOrEqual(-180);
      expect(c.lon).toBeLessThanOrEqual(180);
      expect(c.mapZoom).toBeGreaterThanOrEqual(3);
      expect(c.mapZoom).toBeLessThanOrEqual(15);
    }
  });

  it("finds countries by code including UAE and India", () => {
    expect(findCountryByCode("AE")?.name).toBe("United Arab Emirates");
    expect(findCountryByCode("IN")?.name).toBe("India");
    expect(findCountryByCode("US")?.name).toBe("United States");
    expect(findCountryByCode("ZZ")).toBeUndefined();
  });

  it("lists states for countries like India and United States", () => {
    const inStates = getStatesForCountry("IN");
    expect(inStates.length).toBeGreaterThan(25);
    expect(inStates.some((s) => s.name === "Tamil Nadu")).toBe(true);
    const usStates = getStatesForCountry("US");
    expect(usStates.length).toBeGreaterThan(45);
    expect(usStates.some((s) => s.name === "California")).toBe(true);
    expect(getStatesForCountry("ZZ")).toEqual([]);
  });
});
