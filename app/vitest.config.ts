import { defineConfig } from "vitest/config";
import fs from "fs";
import path from "path";

// Node-ABI SQLite binding for store tests (built by `npm run pretest`).
const sqliteBinding = path.resolve(__dirname, `.cache/node-sqlite/node-${process.versions.modules}/better_sqlite3.node`);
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
