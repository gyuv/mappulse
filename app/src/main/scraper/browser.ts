/**
 * Browser launch + identity hygiene. Electron-free so the probe CLI can use it.
 *
 * Detection research (see docs/RUST_REWRITE_PLAN.md §1.2) says the biggest
 * self-inflicted tells were:
 *   - launching the old `chromium-headless-shell` build (most fingerprintable),
 *   - `--no-sandbox` on desktop,
 *   - a User-Agent pool that contradicts the real engine (Chrome 127–131,
 *     Safari, Edge, Opera UAs on a much newer Chromium), so UA, client hints and
 *     engine features disagree.
 *
 * So: prefer the user's installed Google Chrome, then full Chromium in new
 * headless mode, and only fall back to the headless shell. Never invent a UA;
 * use the browser's own, minus the "Headless" token.
 */
import fs from "fs";
import os from "os";
import path from "path";
import {
  chromium,
  type Browser,
  type BrowserContextOptions,
  type LaunchOptions,
  type Page,
} from "patchright";

export type BrowserFlavor = "system-chrome" | "chromium" | "headless-shell";

export interface LaunchedBrowser {
  browser: Browser;
  flavor: BrowserFlavor;
  /** The browser's own UA with "HeadlessChrome" → "Chrome". */
  userAgent: string;
}

export interface ProxyConfig {
  server: string;
  username?: string;
  password?: string;
}

/** Known install locations of Google Chrome (stable) per platform. */
export function systemChromePaths(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      path.join(os.homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
    ];
  }
  if (platform === "win32") {
    const roots = [
      process.env["PROGRAMFILES"],
      process.env["PROGRAMFILES(X86)"],
      process.env["LOCALAPPDATA"],
    ];
    return roots.filter(Boolean).map((r) => path.join(r!, "Google/Chrome/Application/chrome.exe"));
  }
  return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"];
}

export function hasSystemChrome(): boolean {
  return systemChromePaths().some((p) => fs.existsSync(p));
}

/**
 * Strip the headless marker and apply Chrome's UA reduction (MAJOR.0.0.0), so
 * the UA matches what a normal desktop Chrome of the same version sends.
 */
export function honestUserAgent(rawUa: string): string {
  return rawUa
    .replace(/HeadlessChrome\//, "Chrome/")
    .replace(/Chrome\/(\d+)\.[\d.]+/, "Chrome/$1.0.0.0");
}

/**
 * Browser-level language for a job's search language (`hl`).
 *
 * Why not Playwright's per-context `locale`: it is a CDP override that only
 * the page sees. Web Workers keep the real browser languages, so page and
 * worker disagree (rebrowser bot-detector "workerConsistency"), and that held
 * even for `hl=en` on an en-GB machine. `--accept-lang` sets Chrome's own
 * language preference, so navigator.languages (page and workers) and the
 * Accept-Language header all agree, like a user who added a language.
 *
 * English jobs keep the browser's own setting untouched. Google's results
 * language is driven by `hl=` in every request either way.
 */
export function acceptLangArg(hl: string | undefined): string | null {
  const lang = (hl ?? "").trim();
  if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(lang)) return null;
  if (/^en\b/i.test(lang)) return null;
  const base = lang.split("-")[0]!.toLowerCase();
  const langs = [lang, ...(base !== lang ? [base] : []), "en-US", "en"];
  return `--accept-lang=${langs.join(",")}`;
}

function baseArgs(hl?: string): string[] {
  const args = ["--disable-blink-features=AutomationControlled"];
  const lang = acceptLangArg(hl);
  if (lang) args.push(lang);
  // Linux containers often can't use the sandbox; desktops can and should.
  if (process.platform === "linux" && process.getuid?.() === 0) args.push("--no-sandbox");
  return args;
}

/**
 * Launch the most authentic browser available.
 * Order: installed Chrome → full Chromium (new headless) → bundled headless shell.
 * Set GMAPS_BROWSER=system-chrome|chromium|headless-shell to force one.
 */
export async function launchBrowser(
  opts: { headless?: boolean; proxy?: ProxyConfig; hl?: string } = {}
): Promise<LaunchedBrowser> {
  const base: LaunchOptions = {
    headless: opts.headless ?? true,
    args: baseArgs(opts.hl),
    ...(opts.proxy ? { proxy: opts.proxy } : {}),
  };

  const forced = process.env.GMAPS_BROWSER as BrowserFlavor | undefined;
  const order: BrowserFlavor[] = forced
    ? [forced]
    : [...(hasSystemChrome() ? (["system-chrome"] as const) : []), "chromium", "headless-shell"];

  const failures: BrowserLaunchError["attempts"] = [];
  for (const flavor of order) {
    const launchOpts: LaunchOptions =
      flavor === "system-chrome"
        ? { ...base, channel: "chrome" }
        : flavor === "chromium"
          ? { ...base, channel: "chromium" } // full build, new headless mode
          : base; // default headless → chromium-headless-shell
    // Installed Chrome can be slow to start on a busy machine: one retry.
    const tries = flavor === "system-chrome" ? 2 : 1;
    for (let attempt = 1; attempt <= tries; attempt++) {
      try {
        const browser = await chromium.launch({ timeout: 60_000, ...launchOpts });
        const userAgent = await readUserAgent(browser);
        return { browser, flavor, userAgent };
      } catch (err) {
        if (attempt === tries) {
          const message = err instanceof Error ? err.message : String(err);
          failures.push({
            flavor,
            message,
            missing: /Executable doesn't exist|not found|ENOENT/i.test(message),
          });
        }
      }
    }
  }
  throw new BrowserLaunchError(failures);
}

/** Every launch attempt failed; keeps each reason so the user sees the real one. */
export class BrowserLaunchError extends Error {
  constructor(
    public readonly attempts: Array<{ flavor: BrowserFlavor; message: string; missing: boolean }>
  ) {
    const label: Record<BrowserFlavor, string> = {
      "system-chrome": "Google Chrome",
      chromium: "Chromium",
      "headless-shell": "built-in browser",
    };
    super(
      attempts.every((a) => a.missing)
        ? "No usable browser found. Install Google Chrome, or open Settings → Browser and click Install."
        : "Could not start a browser: " +
            attempts
              .filter((a) => !a.missing)
              .map((a) => `${label[a.flavor]}: ${a.message.split("\n")[0]}`)
              .join("; ")
    );
    this.name = "BrowserLaunchError";
  }

  get allMissing(): boolean {
    return this.attempts.every((a) => a.missing);
  }
}

async function readUserAgent(browser: Browser): Promise<string> {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    return honestUserAgent(await page.evaluate(() => navigator.userAgent));
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * Any launched browser an identity can live in. Engines that spoof their own
 * fingerprint (Camoufox, CloakBrowser) set managesFingerprint so we don't
 * override their UA and viewport with values that contradict it.
 */
export interface IdentityBrowser {
  browser: Browser;
  userAgent: string;
  managesFingerprint?: boolean;
}

/** Context options for one consistent identity. */
export function identityContextOptions(
  launched: IdentityBrowser,
  o: { proxy?: ProxyConfig; storageStatePath?: string } = {}
): BrowserContextOptions {
  return {
    ...(launched.managesFingerprint || !launched.userAgent
      ? {}
      : { userAgent: launched.userAgent, viewport: { width: 1440, height: 900 } }),
    // No `locale` here: languages are set at launch (acceptLangArg).
    ...(o.proxy ? { proxy: o.proxy } : {}),
    ...(o.storageStatePath && fs.existsSync(o.storageStatePath)
      ? { storageState: o.storageStatePath }
      : {}),
  };
}

// ─── Proxy parsing ──────────────────────────────────────────────────────────

/**
 * Parse `scheme://user:pass@host:port` (or `host:port`, default http) into
 * Playwright's proxy shape. Chromium ignores credentials embedded in the
 * server URL, so they must be passed separately.
 */
export function parseProxy(raw: string): ProxyConfig {
  let s = raw.trim();
  if (!/^[a-z0-9]+:\/\//i.test(s)) s = `http://${s}`;
  const u = new URL(s);
  const scheme = u.protocol.replace(":", "").toLowerCase();
  if (!["http", "https", "socks5", "socks5h", "socks4"].includes(scheme)) {
    throw new Error(`Unsupported proxy scheme "${scheme}" in ${redactProxy(raw)}`);
  }
  // Chromium speaks socks5 with remote DNS already; normalise socks5h.
  const serverScheme = scheme === "socks5h" ? "socks5" : scheme;
  return {
    server: `${serverScheme}://${u.hostname}${u.port ? `:${u.port}` : ""}`,
    ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
    ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
  };
}

/** Hide credentials when logging a proxy. */
export function redactProxy(raw: string): string {
  return raw.replace(/\/\/[^@/]+@/, "//***@");
}

// ─── Fingerprint self-check ─────────────────────────────────────────────────

export interface FingerprintReport {
  userAgent: string;
  webdriver: boolean | undefined;
  brands: string[];
  platform: string;
  languages: string[];
  plugins: number;
  hasWindowChrome: boolean;
  headlessInUa: boolean;
  /** sec-ch-ua header actually sent on the last navigation, if captured. */
  secChUa?: string;
}

/** What a site can see about us. Used by `npm run probe -- --fingerprint`. */
export async function inspectFingerprint(page: Page): Promise<FingerprintReport> {
  const fp = await page.evaluate(() => {
    const nav = navigator as Navigator & {
      userAgentData?: { brands: Array<{ brand: string; version: string }>; platform: string };
    };
    return {
      userAgent: nav.userAgent,
      webdriver: nav.webdriver,
      brands: (nav.userAgentData?.brands ?? []).map((b) => `${b.brand} ${b.version}`),
      platform: nav.userAgentData?.platform ?? nav.platform,
      languages: Array.from(nav.languages ?? []),
      plugins: nav.plugins?.length ?? 0,
      hasWindowChrome: typeof (window as unknown as { chrome?: unknown }).chrome === "object",
    };
  });
  return {
    ...fp,
    headlessInUa: /Headless/i.test(fp.userAgent) || fp.brands.some((b) => /Headless/i.test(b)),
  };
}
