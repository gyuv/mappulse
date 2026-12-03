/**
 * electron-builder afterPack hook for macOS.
 *
 * Prevents cross-architecture native-addon mismatches (such as arm64 binaries
 * landing inside an Intel x64 app bundle when built on Apple Silicon CI):
 *   1. Verifies better_sqlite3.node matches the packaged target arch (and
 *      rebuilds it via @electron/rebuild for that arch if mismatched).
 *   2. Prunes mismatched impit-darwin-* bindings and verifies the target arch
 *      impit binary is present and has the expected Mach-O slice.
 *   3. Verifies the bundled Chromium headless-shell matches the target arch.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

const ARCH_MAP = {
  1: { npmArch: "x64", macho: "x86_64" },
  3: { npmArch: "arm64", macho: "arm64" },
};

function lipoArchs(filePath) {
  return execFileSync("lipo", ["-archs", filePath], { encoding: "utf8" }).trim().split(/\s+/);
}

function findFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findFiles(full, predicate, out);
    } else if (predicate(entry.name, full)) {
      out.push(full);
    }
  }
  return out;
}

export default async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  const target = ARCH_MAP[context.arch];
  if (!target) {
    console.log(`[afterPack] Skipping single-arch verification for arch=${context.arch}`);
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const resourcesDir = path.join(context.appOutDir, appName, "Contents", "Resources");
  const unpackedModules = path.join(resourcesDir, "app.asar.unpacked", "node_modules");

  console.log(`[afterPack] Verifying macOS ${target.npmArch} (${target.macho}) binaries in ${appName}`);

  // 1. Verify (and if needed rebuild) better-sqlite3 for the target arch.
  const sqliteNode = path.join(
    unpackedModules,
    "better-sqlite3",
    "build",
    "Release",
    "better_sqlite3.node"
  );
  if (!fs.existsSync(sqliteNode)) {
    throw new Error(`[afterPack] Missing better_sqlite3.node at ${sqliteNode}`);
  }

  let sqliteArchs = lipoArchs(sqliteNode);
  if (!sqliteArchs.includes(target.macho)) {
    console.log(
      `[afterPack] better_sqlite3.node is [${sqliteArchs.join(", ")}], rebuilding for ${target.npmArch}…`
    );
    const appDir = context.packager.projectDir;
    const rebuildBin = path.join(appDir, "node_modules", "@electron", "rebuild", "lib", "cli.js");
    execFileSync(
      process.execPath,
      [rebuildBin, "-f", "-w", "better-sqlite3", "--arch", target.npmArch],
      { cwd: appDir, stdio: "inherit" }
    );
    const rebuiltReleaseDir = path.join(
      appDir,
      "node_modules",
      "better-sqlite3",
      "build",
      "Release"
    );
    const targetReleaseDir = path.dirname(sqliteNode);
    for (const f of fs.readdirSync(rebuiltReleaseDir)) {
      if (f.endsWith(".node")) {
        fs.copyFileSync(path.join(rebuiltReleaseDir, f), path.join(targetReleaseDir, f));
      }
    }
    sqliteArchs = lipoArchs(sqliteNode);
    if (!sqliteArchs.includes(target.macho)) {
      throw new Error(
        `[afterPack] better_sqlite3.node still lacks ${target.macho} after rebuild: [${sqliteArchs.join(", ")}]`
      );
    }
  }
  console.log(`[afterPack] ✓ better_sqlite3.node: ${sqliteArchs.join(", ")}`);

  // 2. Prune mismatched impit-darwin-* native packages and verify target arch impit binary.
  const wrongDarwinArch = target.npmArch === "x64" ? "arm64" : "x64";
  const impitDirs = [
    path.join(unpackedModules, `impit-darwin-${wrongDarwinArch}`),
    path.join(unpackedModules, "impit", "node_modules", `impit-darwin-${wrongDarwinArch}`),
  ];
  for (const dir of impitDirs) {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      console.log(`[afterPack] Removed mismatched ${path.basename(dir)}`);
    }
  }

  const impitCandidates = [
    path.join(unpackedModules, `impit-darwin-${target.npmArch}`, `impit-node.darwin-${target.npmArch}.node`),
    path.join(
      unpackedModules,
      "impit",
      "node_modules",
      `impit-darwin-${target.npmArch}`,
      `impit-node.darwin-${target.npmArch}.node`
    ),
  ];
  const impitNode = impitCandidates.find((p) => fs.existsSync(p));
  if (!impitNode) {
    throw new Error(
      `[afterPack] Missing impit-darwin-${target.npmArch} native binary. Run: npm install --no-save --os=darwin --cpu=${target.npmArch} impit-darwin-${target.npmArch}`
    );
  }
  const impitArchs = lipoArchs(impitNode);
  if (!impitArchs.includes(target.macho)) {
    throw new Error(
      `[afterPack] ${impitNode} has [${impitArchs.join(", ")}], expected ${target.macho}`
    );
  }
  console.log(`[afterPack] ✓ impit (${target.npmArch}): ${impitArchs.join(", ")}`);

  // 3. Verify every remaining .node file in app.asar.unpacked supports the target arch.
  const nodeFiles = findFiles(unpackedModules, (name) => name.endsWith(".node"));
  for (const file of nodeFiles) {
    const archs = lipoArchs(file);
    if (!archs.includes(target.macho)) {
      throw new Error(
        `[afterPack] Incompatible native addon ${path.relative(unpackedModules, file)}: [${archs.join(", ")}] (expected ${target.macho})`
      );
    }
  }

  // 4. Verify bundled playwright-browsers headless shell matches the target arch.
  const browsersDir = path.join(resourcesDir, "playwright-browsers");
  const shells = findFiles(browsersDir, (name) => name === "chrome-headless-shell");
  if (shells.length === 0) {
    throw new Error(`[afterPack] No bundled chrome-headless-shell found under ${browsersDir}`);
  }
  for (const shellBin of shells) {
    const archs = lipoArchs(shellBin);
    if (!archs.includes(target.macho)) {
      throw new Error(
        `[afterPack] Bundled browser ${shellBin} has [${archs.join(", ")}], expected ${target.macho}`
      );
    }
    console.log(`[afterPack] ✓ chrome-headless-shell: ${archs.join(", ")}`);
  }
}
