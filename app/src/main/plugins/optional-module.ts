/**
 * Load packages that are NOT bundled by default (Camoufox, CloakBrowser).
 *
 * They are heavy (their own browser builds) and carry licences we don't want
 * to ship by default, so they are resolved at runtime from, in order:
 *   1. the app's own node_modules (a build made with them installed), then
 *   2. `~/.gmaps-scraper/plugins/node_modules` (or GMAPS_PLUGIN_DIR), where a
 *      user can `npm i camoufox-js playwright-core` without rebuilding the app.
 */
import { createRequire } from "module";
import os from "os";
import path from "path";

export function pluginDir(): string {
  return process.env.GMAPS_PLUGIN_DIR || path.join(os.homedir(), ".gmaps-scraper", "plugins");
}

function requirers(): NodeRequire[] {
  return [
    require,
    createRequire(path.join(pluginDir(), "node_modules", "_resolver.js")),
    createRequire(path.join(pluginDir(), "_resolver.js")),
  ];
}

/** Resolved path of a package, or null when it isn't installed anywhere. */
export function resolveOptional(name: string): string | null {
  for (const r of requirers()) {
    try {
      return r.resolve(name);
    } catch {
      /* try the next location */
    }
  }
  return null;
}

/** require() an optional package; throws a message that says where to install it. */
export function requireOptional<T>(name: string): T {
  const resolved = resolveOptional(name);
  if (!resolved)
    throw new Error(
      `Optional package "${name}" is not installed. Run: npm i --prefix "${pluginDir()}" ${name}`
    );
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- runtime-resolved optional dependency
  return require(resolved) as T;
}

/**
 * Dynamic import that TypeScript's CommonJS output won't rewrite to require(),
 * for ESM-only packages.
 */
export async function importOptional<T>(name: string): Promise<T> {
  const resolved = resolveOptional(name);
  if (!resolved)
    throw new Error(
      `Optional package "${name}" is not installed. Run: npm i --prefix "${pluginDir()}" ${name}`
    );
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- a real import() for ESM-only packages; tsc's CommonJS output would turn a literal import() into require()
  const dynamicImport = new Function("s", "return import(s)") as (s: string) => Promise<T>;
  const { pathToFileURL } = await import("url");
  return dynamicImport(pathToFileURL(resolved).href);
}
