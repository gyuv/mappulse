import { defineConfig } from "vitest/config";
import fs from "fs";
import path from "path";

// Node-ABI SQLite binding for store tests (built by `npm run pretest` into
// .cache/node-sqlite/node-<abi>-bsq-<better-sqlite3 version>/).
const bsqVersion = (
  JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "node_modules/better-sqlite3/package.json"), "utf8")
  ) as {
    version: string;
  }
).version;
const sqliteBinding = path.resolve(
  __dirname,
  `.cache/node-sqlite/node-${process.versions.modules}-bsq-${bsqVersion}/better_sqlite3.node`
);
if (fs.existsSync(sqliteBinding)) process.env.BETTER_SQLITE3_BINDING = sqliteBinding;

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/main/**/*.ts"],
      exclude: ["src/main/**/*.test.ts"],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src/renderer"),
    },
  },
});
