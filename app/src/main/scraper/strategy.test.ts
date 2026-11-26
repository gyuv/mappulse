import { describe, expect, it } from "vitest";
import { isStrategy, STRATEGIES, STRATEGY_ORDER } from "./strategy";

describe("STRATEGIES", () => {
  it("defines exactly the four presets in order", () => {
    expect(STRATEGY_ORDER).toEqual(["quick", "standard", "detailed", "deep"]);
    for (const key of STRATEGY_ORDER) {
      expect(STRATEGIES[key]).toBeDefined();
    }
  });

  it("increases coverage from quick to deep", () => {
    expect(STRATEGIES.quick.depth).toBeLessThan(STRATEGIES.standard.depth);
    expect(STRATEGIES.standard.depth).toBeLessThan(STRATEGIES.detailed.depth);
    expect(STRATEGIES.detailed.depth).toBeLessThan(STRATEGIES.deep.depth);
    expect(STRATEGIES.quick.zoom).toBeLessThanOrEqual(STRATEGIES.deep.zoom);
  });

  it("only quick enables fast mode", () => {
    expect(STRATEGIES.quick.fastMode).toBe(true);
    expect(STRATEGIES.standard.fastMode).toBe(false);
    expect(STRATEGIES.detailed.fastMode).toBe(false);
    expect(STRATEGIES.deep.fastMode).toBe(false);
  });

  it("gives every preset a description", () => {
    for (const key of STRATEGY_ORDER) {
      expect(STRATEGIES[key].description.length).toBeGreaterThan(0);
    }
  });
});

describe("isStrategy", () => {
  it("accepts known strategy keys", () => {
    for (const key of STRATEGY_ORDER) {
      expect(isStrategy(key)).toBe(true);
    }
  });

  it("rejects unknown values", () => {
    expect(isStrategy("turbo")).toBe(false);
    expect(isStrategy("")).toBe(false);
    expect(isStrategy(15)).toBe(false);
    expect(isStrategy(null)).toBe(false);
    expect(isStrategy(undefined)).toBe(false);
  });
});
