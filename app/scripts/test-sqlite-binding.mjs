/**
 * Fetch a better-sqlite3 native binding built for the *current Node* ABI into
 * .cache/node-sqlite/, so vitest (plain Node) can open SQLite while the app's
 * own binding stays compiled for Electron (`npm run rebuild:native`).
 * Store tests read the path from BETTER_SQLITE3_BINDING (see vitest.config.ts).
 */
import { execFileSync } from "child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(root, "node_modules", "better-sqlite3", "package.json"), "utf8"));
// Keyed on the better-sqlite3 version too: a cached binding from before an
// upgrade would otherwise keep the store tests on the old SQLite.
const outDir = path.join(root, ".cache", "node-sqlite", `node-${process.versions.modules}-bsq-${pkg.version}`);
const binding = path.join(outDir, "better_sqlite3.node");
if (existsSync(binding)) {
  console.log(`node sqlite binding present: ${binding}`);
  process.exit(0);
}
const work = path.join(root, ".cache", "node-sqlite", "work");
rmSync(work, { recursive: true, force: true });
cpSync(path.join(root, "node_modules", "better-sqlite3"), work, { recursive: true });
rmSync(path.join(work, "build"), { recursive: true, force: true });
try {
  // Run the tools' JavaScript entry points with this Node. node_modules/.bin/<tool>
  // is a shell script on macOS and Linux but a .cmd file on Windows, which
  // execFileSync cannot start.
  execFileSync(process.execPath, [path.join(root, "node_modules", "prebuild-install", "bin.js"), "--runtime", "node", "--target", process.versions.node], {
    cwd: work,
    stdio: "inherit",
  });
} catch {
  // No prebuilt for this Node version: compile (needs a C++ toolchain, ~1 min).
  console.log("No prebuilt binding; compiling with node-gyp…");
  execFileSync(process.execPath, [path.join(root, "node_modules", "node-gyp", "bin", "node-gyp.js"), "rebuild", "--release"], { cwd: work, stdio: "inherit" });
}
mkdirSync(outDir, { recursive: true });
cpSync(path.join(work, "build", "Release", "better_sqlite3.node"), binding);
rmSync(work, { recursive: true, force: true });
console.log(`node sqlite binding ready: ${binding}`);
