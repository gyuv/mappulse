/**
 * Browser engine plugins.
 *
 * | id                | role           | licence               | ships                         |
 * |-------------------|----------------|-----------------------|-------------------------------|
 * | patchright-chrome | google, enrich | Apache-2.0            | yes (uses your Chrome)        |
 * | camoufox          | google, enrich | MPL-2.0 (bundling OK) | code bundled; browser is a    |
 * |                   |                |                       | one-click in-app download     |
 *
 * Plugins with licences we can't distribute under (AGPL, proprietary
 * binaries) are deliberately not part of the app.
 *
 * The research (docs/RUST_REWRITE_PLAN.md §1.2) says HTTP-first is the
 * strategy and every browser — stealth-patched or not — is a fallback. So
 * engines are swappable for A/B testing, not a promise of "undetectable".
 */
import fs from "fs";
import os from "os";
import path from "path";
import type { Browser } from "patchright";
import { honestUserAgent, launchBrowser } from "../scraper/browser";
import { importEsm, pluginDir } from "./optional-module";
import type {
  BrowserEnginePlugin,
  EngineBrowser,
  EngineLaunchOptions,
  InstallProgress,
  PluginStatus,
} from "./types";

async function ownUserAgent(browser: Browser): Promise<string> {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    return honestUserAgent(await page.evaluate(() => navigator.userAgent));
  } finally {
    await ctx.close().catch(() => {});
  }
}

// ─── Patchright + real Chrome (default) ─────────────────────────────────────

export const patchrightChrome: BrowserEnginePlugin = {
  meta: {
    id: "patchright-chrome",
    kind: "browser-engine",
    name: "Chrome (Patchright)",
    description:
      "Your installed Google Chrome driven by Patchright (patched Playwright without the Runtime.enable leak). Falls back to bundled Chromium.",
    licence: "Apache-2.0",
    homepage: "https://github.com/Kaliiiiiiiiii-Vinyzu/patchright",
    platforms: ["darwin", "win32", "linux"],
  },
  roles: ["google", "enrich"],
  status: () => ({ available: true }),
  async launch(o: EngineLaunchOptions): Promise<EngineBrowser> {
    const launched = await launchBrowser({ headless: o.headless, proxy: o.proxy, hl: o.locale });
    return {
      browser: launched.browser,
      engine: "patchright-chrome",
      flavor: launched.flavor,
      userAgent: launched.userAgent,
      managesFingerprint: false,
      close: () => launched.browser.close().catch(() => {}),
    };
  },
};

// ─── Camoufox (Firefox, C++-level fingerprint spoofing) ─────────────────────

/** Where the Camoufox browser is installed (inside the app's own data). */
export function camoufoxDir(): string {
  return path.join(pluginDir(), "camoufox");
}

/** camoufox-js reads this when it loads, so set it before the first import. */
function useCamoufoxDir(): void {
  process.env.CAMOUFOX_INSTALL_DIR = camoufoxDir();
}

/** Is a Camoufox build installed? (browsers/<repo>/<build>/version.json) */
export function camoufoxInstalled(): boolean {
  const root = path.join(camoufoxDir(), "browsers");
  try {
    for (const repo of fs.readdirSync(root))
      for (const build of fs.readdirSync(path.join(root, repo)))
        if (fs.existsSync(path.join(root, repo, build, "version.json"))) return true;
  } catch {
    /* not installed */
  }
  return false;
}

/**
 * Camoufox wants a full locale ("de-DE"); its language-only lookup crashes
 * (camoufox-js 0.13). Map the job's search language to its usual region, and
 * return undefined (let Camoufox choose from the exit IP) when unsure.
 */
const DEFAULT_REGION: Record<string, string> = {
  en: "US",
  de: "DE",
  fr: "FR",
  es: "ES",
  it: "IT",
  pt: "BR",
  nl: "NL",
  pl: "PL",
  ru: "RU",
  tr: "TR",
  ar: "AE",
  ja: "JP",
  ko: "KR",
  zh: "CN",
  hi: "IN",
  sv: "SE",
  da: "DK",
  fi: "FI",
  nb: "NO",
  no: "NO",
  cs: "CZ",
  el: "GR",
  he: "IL",
  id: "ID",
  th: "TH",
  vi: "VN",
  uk: "UA",
  ro: "RO",
  hu: "HU",
};
export function camoufoxLocale(hl: string | undefined): string | undefined {
  const lang = (hl ?? "").trim();
  if (!lang) return undefined;
  const m = lang.match(/^([a-zA-Z]{2,3})[-_]([a-zA-Z]{2})$/);
  if (m) return `${m[1]!.toLowerCase()}-${m[2]!.toUpperCase()}`;
  const region = DEFAULT_REGION[lang.toLowerCase()];
  return region ? `${lang.toLowerCase()}-${region}` : undefined;
}

interface CamoufoxModule {
  Camoufox(o: Record<string, unknown>): Promise<unknown>;
}

interface Fetcher {
  init(): Promise<void>;
  install(): Promise<void>;
  url: string;
  verstr: string;
}
interface PkgManModule {
  CamoufoxFetcher: new () => Fetcher;
  CamoufoxFetcher_cleanup?: () => void;
}

function camoufoxStatus(): PluginStatus {
  return camoufoxInstalled()
    ? { available: true }
    : { available: false, reason: "Not downloaded yet." };
}

/** Newest temp download Camoufox's installer is writing, newer than `since`. */
function findDownload(since: number): string | null {
  let best: { file: string; mtime: number } | null = null;
  try {
    for (const name of fs.readdirSync(os.tmpdir())) {
      if (!name.startsWith("camoufox-")) continue;
      const file = path.join(os.tmpdir(), name, "camoufox.zip");
      const st = fs.statSync(file, { throwIfNoEntry: false });
      if (st && st.mtimeMs >= since && (!best || st.mtimeMs > best.mtime))
        best = { file, mtime: st.mtimeMs };
    }
  } catch {
    /* tmp dir unreadable */
  }
  return best?.file ?? null;
}

async function contentLength(url: string): Promise<number> {
  try {
    const res = await fetch(url, { method: "HEAD", redirect: "follow" });
    return Number(res.headers.get("content-length")) || 0;
  } catch {
    return 0;
  }
}

let installing: Promise<void> | null = null;

export const camoufox: BrowserEnginePlugin = {
  meta: {
    id: "camoufox",
    kind: "browser-engine",
    name: "Camoufox (Firefox)",
    description:
      "A Firefox build that spoofs its fingerprint in C++ rather than JavaScript. A second identity family when Chrome identities get flagged. Proxy-aware timezone and locale (geoip). One-time download.",
    licence: "MPL-2.0",
    homepage: "https://github.com/daijro/camoufox",
    platforms: ["darwin", "win32", "linux"],
  },
  roles: ["google", "enrich"],
  status: camoufoxStatus,
  installable: true,
  installSizeHint: "about 310 MB",
  /**
   * Download and unpack the Camoufox browser, reporting progress. Uses the
   * package's own installer (checksum-verified, staged then renamed, so an
   * interrupted download never leaves a half-installed browser) and reads the
   * temp file it writes to report real bytes.
   */
  install(onProgress: (p: InstallProgress) => void): Promise<void> {
    installing ??= (async () => {
      useCamoufoxDir();
      fs.mkdirSync(camoufoxDir(), { recursive: true });
      onProgress({ phase: "prepare", received: 0, total: 0 });
      const pkg = await importEsm<PkgManModule>("camoufox-js/dist/pkgman.js");
      const fetcher = new pkg.CamoufoxFetcher();
      await fetcher.init();
      const total = await contentLength(fetcher.url);
      const started = Date.now() - 1000;
      onProgress({ phase: "download", received: 0, total });
      let received = 0;
      const timer = setInterval(() => {
        const file = findDownload(started);
        if (!file) return;
        received = fs.statSync(file, { throwIfNoEntry: false })?.size ?? received;
        const done = total > 0 && received >= total;
        onProgress({ phase: done ? "unpack" : "download", received, total });
      }, 250);
      try {
        await fetcher.install();
      } finally {
        clearInterval(timer);
      }
      onProgress({ phase: "done", received: total, total });
    })().finally(() => {
      installing = null;
    });
    return installing;
  },
  uninstall(): Promise<void> {
    return fs.promises.rm(camoufoxDir(), { recursive: true, force: true });
  },
  async launch(o: EngineLaunchOptions): Promise<EngineBrowser> {
    const st = camoufoxStatus();
    if (!st.available) throw new Error(`Camoufox unavailable: ${st.reason}`);
    useCamoufoxDir();
    const mod = await importEsm<CamoufoxModule>("camoufox-js");
    const browser = (await mod.Camoufox({
      headless: o.headless ?? true,
      ...(o.proxy ? { proxy: o.proxy, geoip: true } : {}),
      ...(camoufoxLocale(o.locale) ? { locale: camoufoxLocale(o.locale) } : {}),
      humanize: true,
    })) as Browser;
    return {
      browser,
      engine: "camoufox",
      flavor: `camoufox ${browser.version()}`,
      userAgent: await ownUserAgent(browser),
      managesFingerprint: true,
      close: () => browser.close().catch(() => {}),
    };
  },
};

export const BROWSER_ENGINES: readonly BrowserEnginePlugin[] = [patchrightChrome, camoufox];
