import type { HttpRequestOptions, HttpSession } from "../plugins/types";
import { httpSessionTransport, searchCell } from "./cell-search";
import { DETECTOR_SITES, localChecks } from "./detectors";
import type { FingerprintReport } from "./browser";

const site = (id: string) => DETECTOR_SITES.find((s) => s.id === id)!;

describe("detector verdicts", () => {
  it("never reports a pass when the page changed (unknown instead)", () => {
    for (const s of DETECTOR_SITES) expect(s.judge("Lorem ipsum").verdict).toBe("unknown");
  });

  it("reads Sannysoft and rebrowser result markers", () => {
    expect(site("sannysoft").judge("WebDriver passed Chrome passed Plugins failed")).toEqual({
      verdict: "fail",
      detail: "2 passed, 1 failed",
    });
    expect(
      site("rebrowser").judge(
        "🟢 runtimeEnableLeak\t7 ms\n🟡 workerConsistency\t402 ms\n🟡 languages in a Web Worker differs\n🔴 storagePartitioning\t853 ms"
      )
    ).toEqual({
      verdict: "fail",
      detail: "1 green · warn: workerConsistency · red: storagePartitioning",
    });
    expect(site("rebrowser").judge("🟢 runtimeEnableLeak\n🟢 headless").verdict).toBe("pass");
  });

  it("reads the Fingerprint playground bot signal", () => {
    expect(site("fingerprint-com").judge('Bot detection\nbot: "not_detected"')).toEqual({
      verdict: "pass",
      detail: "bot: not_detected",
    });
    expect(site("fingerprint-com").judge('bot: "bad"').verdict).toBe("fail");
  });

  it("reads CreepJS headless/stealth percentages", () => {
    expect(site("creepjs").judge("33% like headless 0% stealth").verdict).toBe("fail");
    expect(site("creepjs").judge("0% like headless 0% stealth").verdict).toBe("pass");
  });
});

describe("local fingerprint checks", () => {
  const clean: FingerprintReport = {
    userAgent: "Mozilla/5.0 (Macintosh) Chrome/158.0.0.0 Safari/537.36",
    webdriver: false,
    brands: ["Google Chrome 158", "Chromium 158"],
    platform: "macOS",
    languages: ["en-US"],
    plugins: 5,
    hasWindowChrome: true,
    headlessInUa: false,
  };

  it("passes a real Chrome", () => {
    expect(localChecks(clean).every((c) => c.ok)).toBe(true);
  });

  it("flags webdriver, headless tokens and a UA that disagrees with client hints", () => {
    const bad = localChecks({
      ...clean,
      webdriver: true,
      headlessInUa: true,
      brands: ["Chromium 151"],
    });
    expect(bad.filter((c) => !c.ok).map((c) => c.id)).toEqual([
      "webdriver",
      "headless-token",
      "ua-client-hints",
    ]);
  });

  it("does not demand window.chrome from Firefox engines", () => {
    const firefox = localChecks({
      ...clean,
      userAgent: "Mozilla/5.0 (Macintosh; rv:135.0) Gecko/20100101 Firefox/135.0",
      brands: [],
      hasWindowChrome: false,
    });
    expect(firefox.find((c) => c.id === "window-chrome")!.ok).toBe(true);
  });
});

describe("httpSessionTransport (impit search)", () => {
  function session(respond: (url: string) => { status: number; body: string; url?: string }) {
    const seen: Array<{ url: string; opts: HttpRequestOptions | undefined }> = [];
    const s: HttpSession = {
      impersonates: true,
      async request(url, opts) {
        seen.push({ url, opts });
        const r = respond(url);
        return {
          status: r.status,
          url: r.url ?? url,
          body: r.body,
          headers: new Headers(r.status === 429 ? { "retry-after": "1" } : {}),
        };
      },
    };
    return { s, seen };
  }

  it("sends Accept-Language and a Maps referer, and classifies the body", async () => {
    const { s, seen } = session(() => ({ status: 200, body: ")]}'\n[]" }));
    const res = await searchCell(httpSessionTransport(s, "de"), {
      keyword: "cafe",
      lat: 25,
      lon: 55,
      zoom: 15,
      hl: "de",
      maxRetries: 0,
    });
    expect(res.outcome).toMatch(/empty|parse_error/);
    expect(seen[0]!.url).toContain("tbm=map");
    expect(seen[0]!.opts!.headers).toMatchObject({ "Accept-Language": "de,en;q=0.8" });
  });

  it("maps a /sorry/ redirect to captcha and passes Retry-After through", async () => {
    const sorry = session(() => ({
      status: 200,
      body: "<html>",
      url: "https://www.google.com/sorry/index",
    }));
    const r1 = await searchCell(httpSessionTransport(sorry.s, "en"), {
      keyword: "x",
      lat: 0,
      lon: 0,
      zoom: 15,
      hl: "en",
      maxRetries: 0,
    });
    expect(r1.outcome).toBe("captcha");

    const limited = session(() => ({ status: 429, body: "" }));
    const t = httpSessionTransport(limited.s, "en");
    expect((await t.get("https://www.google.com/search?tbm=map", 1000)).retryAfterSec).toBe(1);
  });
});
