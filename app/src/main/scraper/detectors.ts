/**
 * Bot-detector regression check: what do public fingerprinting test pages
 * say about the browser engine we ship?
 *
 * Two layers, deliberately kept apart:
 *  - Local checks (deterministic, ours): navigator.webdriver, headless tokens
 *    in UA / client hints, plugins, window.chrome, UA ↔ client-hint version
 *    agreement. These gate CI.
 *  - Remote detector pages (third-party, change without notice): we save a
 *    screenshot and a text excerpt, and apply a best-effort verdict pattern.
 *    "unknown" is an honest answer when a page changed — never a pass.
 *
 * Electron-free; used by `npm run probe -- --detectors` and Settings.
 */
import fs from "fs";
import path from "path";
import type { Page } from "patchright";
import { inspectFingerprint, type FingerprintReport } from "./browser";

export type Verdict = "pass" | "fail" | "unknown" | "error";

export interface DetectorSite {
  id: string;
  name: string;
  url: string;
  /** Time for the page's own tests to finish. */
  settleMs: number;
  /** Return a verdict from the page's visible text (best effort). */
  judge(text: string): { verdict: Verdict; detail: string };
}

function firstMatch(text: string, re: RegExp): string | null {
  const m = text.match(re);
  return m ? m[0].replace(/\s+/g, " ").trim().slice(0, 120) : null;
}

export const DETECTOR_SITES: readonly DetectorSite[] = [
  {
    id: "sannysoft",
    name: "Sannysoft bot test",
    url: "https://bot.sannysoft.com/",
    settleMs: 4000,
    judge(text) {
      // Result cells read "passed"/"failed" (or "missing (failed)").
      const failed = (text.match(/\bfailed\b/gi) ?? []).length;
      const passed = (text.match(/\bpassed\b|\bok\b/gi) ?? []).length;
      if (passed + failed === 0) return { verdict: "unknown", detail: "no result cells found" };
      return {
        verdict: failed === 0 ? "pass" : "fail",
        detail: `${passed} passed, ${failed} failed`,
      };
    },
  },
  {
    id: "rebrowser",
    name: "rebrowser bot-detector",
    url: "https://bot-detector.rebrowser.net/",
    settleMs: 6000,
    judge(text) {
      const lines = text.split("\n");
      // Result rows are "<mark> <testName>\t<time>"; skip the explanation lines.
      const named = (mark: string) =>
        lines
          .map((l) => l.match(new RegExp(`^${mark}\\s*([A-Za-z]\\w*)\\t`))?.[1])
          .filter((n): n is string => !!n);
      const red = named("🔴");
      const yellow = [...new Set(named("🟡"))];
      const green = (text.match(/🟢/g) ?? []).length;
      if (red.length + green + yellow.length === 0)
        return { verdict: "unknown", detail: "no test markers found" };
      const parts = [`${green} green`];
      if (yellow.length) parts.push(`warn: ${yellow.join(", ")}`);
      if (red.length) parts.push(`red: ${red.join(", ")}`);
      return { verdict: red.length === 0 ? "pass" : "fail", detail: parts.join(" · ") };
    },
  },
  {
    id: "creepjs",
    name: "CreepJS",
    url: "https://abrahamjuliot.github.io/creepjs/",
    settleMs: 12000,
    judge(text) {
      const headless = text.match(/(\d+)%\s*(?:like\s+)?headless/i);
      const stealth = text.match(/(\d+)%\s*stealth/i);
      if (!headless && !stealth) return { verdict: "unknown", detail: "scores not found" };
      const h = Number(headless?.[1] ?? 0);
      const s = Number(stealth?.[1] ?? 0);
      return {
        verdict: h <= 30 && s <= 30 ? "pass" : "fail",
        detail: `headless ${headless ? `${h}%` : "?"}, stealth ${stealth ? `${s}%` : "?"}`,
      };
    },
  },
  {
    id: "browserscan",
    name: "BrowserScan bot detection",
    url: "https://www.browserscan.net/bot-detection",
    settleMs: 8000,
    judge(text) {
      const robot = firstMatch(text, /test results?:?\s*(robot|bot|abnormal)/i);
      const normal = firstMatch(text, /test results?:?\s*normal/i);
      if (robot) return { verdict: "fail", detail: robot };
      if (normal) return { verdict: "pass", detail: normal };
      return { verdict: "unknown", detail: "verdict text not found" };
    },
  },
  {
    id: "fingerprint-com",
    name: "Fingerprint playground",
    url: "https://demo.fingerprint.com/playground",
    settleMs: 10000,
    judge(text) {
      // The playground prints the Smart Signals JSON: bot: "not_detected" | "good" | "bad".
      const m = text.match(/\bbot:\s*"?([a-z_]+)"?/i);
      if (!m) return { verdict: "unknown", detail: "bot signal not found" };
      const v = m[1]!.toLowerCase();
      return { verdict: v === "bad" ? "fail" : "pass", detail: `bot: ${v}` };
    },
  },
];

export interface LocalCheck {
  id: string;
  ok: boolean;
  detail: string;
}

/** Deterministic checks on what the page can see. These gate CI. */
export function localChecks(fp: FingerprintReport): LocalCheck[] {
  const uaMajor = fp.userAgent.match(/Chrome\/(\d+)/)?.[1];
  const brandMajor = fp.brands.find((b) => /Chrom/.test(b))?.match(/(\d+)/)?.[1];
  return [
    {
      id: "webdriver",
      ok: fp.webdriver !== true,
      detail: `navigator.webdriver = ${String(fp.webdriver)}`,
    },
    {
      id: "headless-token",
      ok: !fp.headlessInUa,
      detail: fp.headlessInUa ? "Headless in UA or brands" : "clean",
    },
    {
      id: "ua-client-hints",
      ok: !uaMajor || !brandMajor || uaMajor === brandMajor,
      detail: `UA ${uaMajor ?? "-"} vs client hints ${brandMajor ?? "-"}`,
    },
    {
      id: "window-chrome",
      ok: !uaMajor || fp.hasWindowChrome,
      detail: uaMajor
        ? `window.chrome ${fp.hasWindowChrome ? "present" : "missing"}`
        : "not Chromium",
    },
    { id: "plugins", ok: fp.plugins > 0, detail: `${fp.plugins} plugins` },
  ];
}

export interface SiteResult {
  id: string;
  name: string;
  url: string;
  verdict: Verdict;
  detail: string;
  screenshot?: string;
  excerpt?: string;
}

export interface DetectorReport {
  engine: string;
  flavor: string;
  startedAt: string;
  fingerprint: FingerprintReport | null;
  local: LocalCheck[];
  sites: SiteResult[];
  /** All local checks passed (remote verdicts are informational). */
  localOk: boolean;
}

export async function runDetectors(
  newPage: () => Promise<Page>,
  o: {
    engine: string;
    flavor: string;
    outDir?: string;
    sites?: readonly DetectorSite[];
    onSite?: (r: SiteResult) => void;
  }
): Promise<DetectorReport> {
  const sites = o.sites ?? DETECTOR_SITES;
  const startedAt = new Date().toISOString();
  if (o.outDir) fs.mkdirSync(o.outDir, { recursive: true });

  let fingerprint: FingerprintReport | null = null;
  const first = await newPage();
  try {
    await first.goto("https://example.com/", { waitUntil: "domcontentloaded", timeout: 20000 });
    fingerprint = await inspectFingerprint(first);
  } catch {
    /* offline: local checks fall back to about:blank below */
  } finally {
    await first.close().catch(() => {});
  }
  const local = fingerprint ? localChecks(fingerprint) : [];

  const results: SiteResult[] = [];
  for (const site of sites) {
    const page = await newPage();
    let r: SiteResult;
    try {
      await page.goto(site.url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForTimeout(site.settleMs);
      const text = await page.evaluate(() => document.body?.innerText ?? "");
      const j = site.judge(text);
      let screenshot: string | undefined;
      if (o.outDir) {
        screenshot = path.join(o.outDir, `${site.id}.png`);
        await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {
          screenshot = undefined;
        });
      }
      r = {
        id: site.id,
        name: site.name,
        url: site.url,
        ...j,
        screenshot,
        excerpt: text.slice(0, 1500),
      };
    } catch (err) {
      r = {
        id: site.id,
        name: site.name,
        url: site.url,
        verdict: "error",
        detail: err instanceof Error ? err.message.split("\n")[0]! : String(err),
      };
    } finally {
      await page.close().catch(() => {});
    }
    results.push(r);
    o.onSite?.(r);
  }

  const report: DetectorReport = {
    engine: o.engine,
    flavor: o.flavor,
    startedAt,
    fingerprint,
    local,
    sites: results,
    localOk: local.length > 0 && local.every((c) => c.ok),
  };
  if (o.outDir)
    fs.writeFileSync(path.join(o.outDir, "report.json"), JSON.stringify(report, null, 2));
  return report;
}
