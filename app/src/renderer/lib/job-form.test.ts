import { describe, expect, it } from "vitest";
import { durationText, formFromJob } from "./job-form";

describe("durationText", () => {
  it("writes seconds the way the form takes them", () => {
    expect(durationText(900)).toBe("15m");
    expect(durationText(7200)).toBe("2h");
    expect(durationText(90)).toBe("90s");
    expect(durationText(180)).toBe("3m");
  });
  it("gives nothing for a missing or odd value", () => {
    expect(durationText(undefined)).toBeUndefined();
    expect(durationText(0)).toBeUndefined();
    expect(durationText(-5)).toBeUndefined();
    expect(durationText(NaN)).toBeUndefined();
  });
});

describe("formFromJob", () => {
  const job = {
    name: "Riyadh Prov - Riyadh",
    data: {
      keywords: ["IT company", "software company"],
      lang: "ar",
      lat: "24.7136",
      lon: "46.6753",
      radius: 15000,
      zoom: 15,
      depth: 10,
      email: true,
      fast_mode: false,
      max_time: 7200,
      delay: 3,
      proxies: ["http://u:p@10.0.0.1:8080"],
      strategy: "standard",
      monitor_reviews: false,
      place_pages: true,
      search_transport: "impit" as const,
    },
  };

  it("fills the form with what the job was started with", () => {
    expect(formFromJob(job)).toEqual({
      name: "Riyadh Prov - Riyadh",
      keywords: "IT company\nsoftware company",
      lang: "ar",
      lat: "24.7136",
      lon: "46.6753",
      radius: 15000,
      zoom: 15,
      depth: 10,
      email: true,
      fastMode: false,
      maxTime: "2h",
      delay: 3,
      proxies: "http://u:p@10.0.0.1:8080",
      strategy: "standard",
      monitorReviews: false,
      placePages: true,
      searchTransport: "impit",
    });
  });

  it("keeps false and zero values, not just truthy ones", () => {
    const f = formFromJob({ data: { email: false, fast_mode: false, delay: 0, depth: 1 } });
    expect(f.email).toBe(false);
    expect(f.fastMode).toBe(false);
    expect(f.delay).toBe(0);
    expect(f.depth).toBe(1);
  });

  it("leaves out whatever an older job does not have, so nothing is blanked", () => {
    const f = formFromJob({ name: "Old job", data: { keywords: ["cafe"], lat: "25", lon: "55" } });
    expect(f).toEqual({ name: "Old job", keywords: "cafe", lat: "25", lon: "55" });
    expect(f).not.toHaveProperty("strategy");
    expect(f).not.toHaveProperty("proxies");
    expect(formFromJob({})).toEqual({});
    expect(formFromJob({ data: null })).toEqual({});
  });
});
