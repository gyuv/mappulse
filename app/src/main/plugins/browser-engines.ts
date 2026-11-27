/**
 * Browser engine plugins.
 *
 * | id                | role            | licence                   | ships by default |
 * |-------------------|-----------------|---------------------------|------------------|
 * | patchright-chrome | google, enrich  | Apache-2.0                | yes              |
 * | camoufox          | google, enrich  | MPL-2.0 (bundling OK)     | optional package |
 * | lightpanda        | enrich          | AGPL-3.0, separate binary | user-installed   |
 * | cloakbrowser      | google, enrich  | proprietary binary        | optional package |
 *
 * The research (docs/RUST_REWRITE_PLAN.md §1.2) says HTTP-first is the
 * strategy and every browser — stealth-patched or not — is a fallback. So
 * engines are swappable for A/B testing, not a promise of "undetectable".
 */
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { chromium, type Browser } from "patchright";
import { honestUserAgent, launchBrowser } from "../scraper/browser";
import { importOptional, pluginDir, resolveOptional } from "./optional-module";
import {
  platformStatus,
  type BrowserEnginePlugin,
  type EngineBrowser,
  type EngineLaunchOptions,
  type PluginStatus,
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

interface CamoufoxModule {
  Camoufox(o: Record<string, unknown>): Promise<unknown>;
}

function camoufoxStatus(): PluginStatus {
  if (!resolveOptional("camoufox-js"))
    return {
      available: false,
      reason: `Install it with: npm i --prefix "${pluginDir()}" camoufox-js playwright-core@1.62 && npx --prefix "${pluginDir()}" camoufox-js fetch`,
    };
  if (!resolveOptional("playwright-core"))
    return {
      available: false,
      reason: "camoufox-js needs playwright-core (<1.63) installed beside it.",
    };
  return { available: true };
}

export const camoufox: BrowserEnginePlugin = {
  meta: {
    id: "camoufox",
    kind: "browser-engine",
    name: "Camoufox (Firefox)",
    description:
      "A Firefox build that spoofs its fingerprint in C++ rather than JavaScript. A second identity family when Chrome identities get flagged. Proxy-aware timezone and locale (geoip).",
    licence: "MPL-2.0",
    homepage: "https://github.com/daijro/camoufox",
    platforms: ["darwin", "win32", "linux"],
  },
  roles: ["google", "enrich"],
  status: camoufoxStatus,
  async launch(o: EngineLaunchOptions): Promise<EngineBrowser> {
    const st = camoufoxStatus();
    if (!st.available) throw new Error(`Camoufox unavailable: ${st.reason}`);
    const mod = await importOptional<CamoufoxModule>("camoufox-js");
    const browser = (await mod.Camoufox({
      headless: o.headless ?? true,
      ...(o.proxy ? { proxy: o.proxy, geoip: true } : {}),
      ...(o.locale ? { locale: o.locale } : {}),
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

// ─── CloakBrowser (patched Chromium, proprietary binary) ────────────────────

interface CloakModule {
  launch(o: Record<string, unknown>): Promise<unknown>;
}

function cloakStatus(): PluginStatus {
  if (!resolveOptional("cloakbrowser"))
    return {
      available: false,
      reason: `Install it with: npm i --prefix "${pluginDir()}" cloakbrowser playwright-core@1.62`,
    };
  if (!resolveOptional("playwright-core"))
    return { available: false, reason: "cloakbrowser needs playwright-core installed beside it." };
  const keyFile = path.join(os.homedir(), ".cloakbrowser", "license.key");
  if (!process.env.CLOAKBROWSER_LICENSE_KEY && !fs.existsSync(keyFile))
    return {
      available: false,
      reason:
        "CloakBrowser needs a licence key: set CLOAKBROWSER_LICENSE_KEY or run `npx cloakbrowser login`.",
    };
  return { available: true };
}

export const cloakBrowser: BrowserEnginePlugin = {
  meta: {
    id: "cloakbrowser",
    kind: "browser-engine",
    name: "CloakBrowser (patched Chromium)",
    description:
      "Chromium with 87 source-level fingerprint patches. Drop-in Playwright browser; the binary downloads on first launch (~200 MB).",
    licence: "MIT wrapper · proprietary binary",
    homepage: "https://github.com/CloakHQ/CloakBrowser",
    platforms: ["darwin", "win32", "linux"],
    licenceWarning:
      "The CloakBrowser binary is proprietary: every launch needs a licence key, and using it to provide browser functionality to your customers needs an OEM licence from CloakHQ. For your own use only unless you hold that licence.",
  },
  roles: ["google", "enrich"],
  status: cloakStatus,
  async launch(o: EngineLaunchOptions): Promise<EngineBrowser> {
    const st = cloakStatus();
    if (!st.available) throw new Error(`CloakBrowser unavailable: ${st.reason}`);
    const mod = await importOptional<CloakModule>("cloakbrowser");
    const proxy = o.proxy
      ? o.proxy.username
        ? o.proxy.server.replace(
            "://",
            `://${encodeURIComponent(o.proxy.username)}:${encodeURIComponent(o.proxy.password ?? "")}@`
          )
        : o.proxy.server
      : undefined;
    const browser = (await mod.launch({
      headless: o.headless ?? true,
      ...(proxy ? { proxy, geoip: true } : {}),
      ...(o.locale ? { locale: o.locale } : {}),
    })) as Browser;
    return {
      browser,
      engine: "cloakbrowser",
      flavor: `cloakbrowser ${browser.version()}`,
      userAgent: await ownUserAgent(browser),
      managesFingerprint: true,
      close: () => browser.close().catch(() => {}),
    };
  },
};

// ─── Lightpanda (Zig headless browser over CDP; enrichment only) ────────────

/** Where to look for the lightpanda binary. */
export function lightpandaCandidates(): string[] {
  const exe = process.platform === "win32" ? "lightpanda.exe" : "lightpanda";
  const fromPath = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((d) => path.join(d, exe));
  return [
    ...(process.env.LIGHTPANDA_PATH ? [process.env.LIGHTPANDA_PATH] : []),
    path.join(pluginDir(), "bin", exe),
    path.join(os.homedir(), ".local", "bin", exe),
    ...fromPath,
  ];
}

export function findLightpanda(): string | null {
  for (const p of lightpandaCandidates()) {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      /* next */
    }
  }
  return null;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForPort(port: number, child: ChildProcess, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`lightpanda exited with code ${child.exitCode}`);
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect(port, "127.0.0.1");
      s.once("connect", () => {
        s.destroy();
        resolve(true);
      });
      s.once("error", () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`lightpanda did not open its CDP port within ${timeoutMs} ms`);
}

function lightpandaStatus(): PluginStatus {
  const plat = platformStatus(lightpanda.meta);
  if (plat)
    return { ...plat, reason: `${plat.reason} On Windows, Lightpanda only runs under WSL2.` };
  if (!findLightpanda())
    return {
      available: false,
      reason: `Download the lightpanda binary from github.com/lightpanda-io/browser/releases into "${path.join(pluginDir(), "bin")}" (or set LIGHTPANDA_PATH).`,
    };
  return { available: true };
}

export const lightpanda: BrowserEnginePlugin = {
  meta: {
    id: "lightpanda",
    kind: "browser-engine",
    name: "Lightpanda",
    description:
      "A from-scratch headless browser in Zig: runs a site's JavaScript with a fraction of Chrome's memory and start-up time. Used only to render JavaScript-heavy business websites during email enrichment, never for Google.",
    licence: "AGPL-3.0",
    homepage: "https://github.com/lightpanda-io/browser",
    platforms: ["darwin", "linux"],
    licenceWarning:
      "Lightpanda is AGPL-3.0. It runs as a separate program the user installs; the app never bundles it. Telemetry is switched off at launch.",
  },
  roles: ["enrich"],
  status: lightpandaStatus,
  async launch(): Promise<EngineBrowser> {
    const st = lightpandaStatus();
    if (!st.available) throw new Error(`Lightpanda unavailable: ${st.reason}`);
    const bin = findLightpanda()!;
    const port = await freePort();
    const child = spawn(bin, ["serve", "--host", "127.0.0.1", "--port", String(port)], {
      env: { ...process.env, LIGHTPANDA_DISABLE_TELEMETRY: "true" },
      stdio: "ignore",
    });
    const kill = () => {
      if (child.exitCode === null) child.kill();
    };
    try {
      await waitForPort(port, child, 10_000);
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        timeout: 15_000,
      });
      return {
        browser,
        engine: "lightpanda",
        flavor: `lightpanda ${browser.version()}`,
        userAgent: "",
        managesFingerprint: true,
        async close() {
          await browser.close().catch(() => {});
          kill();
        },
      };
    } catch (err) {
      kill();
      throw err;
    }
  },
};

export const BROWSER_ENGINES: readonly BrowserEnginePlugin[] = [
  patchrightChrome,
  camoufox,
  lightpanda,
  cloakBrowser,
];
