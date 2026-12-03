/**
 * Where plugin downloads live, and a loader for ESM-only packages.
 *
 * Plugin code (Camoufox's JavaScript) ships inside the app; the large
 * binaries it drives (the Camoufox browser) are downloaded by the user from
 * Settings → Plugins into `pluginDir()`, never into the app bundle.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";

export function pluginDir(): string {
  return (
    process.env.MAPPULSE_PLUGIN_DIR ||
    process.env.GMAPS_PLUGIN_DIR ||
    path.join(os.homedir(), ".mappulse", "plugins")
  );
}

/**
 * import() of an ESM-only package from a CommonJS build. A literal import()
 * would be compiled to require() by tsc and fail on ESM, so the specifier goes
 * through a real dynamic import. Resolves from the app's own node_modules.
 */
export async function importEsm<T>(name: string): Promise<T> {
  let resolved = require.resolve(name);
  // Packaged: native code (SQLite) can't read inside app.asar, so load the
  // package from its real, unpacked copy and let it find its files there.
  const unpacked = resolved.replace(/app\.asar(?=[\\/])/, "app.asar.unpacked");
  if (unpacked !== resolved && fs.existsSync(unpacked)) resolved = unpacked;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- a real import() for ESM-only packages; tsc's CommonJS output would turn a literal import() into require()
  const dynamicImport = new Function("s", "return import(s)") as (s: string) => Promise<T>;
  return dynamicImport(pathToFileURL(resolved).href);
}
