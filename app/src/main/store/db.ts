import Database from "better-sqlite3";

/**
 * Open a SQLite database. Tests run under plain Node while the app's
 * better-sqlite3 binding is compiled for Electron, so vitest points
 * BETTER_SQLITE3_BINDING at a Node-ABI build (scripts/test-sqlite-binding.mjs).
 */
export function openDatabase(file: string): Database.Database {
  const nativeBinding = process.env.BETTER_SQLITE3_BINDING;
  return new Database(file, nativeBinding ? { nativeBinding } : {});
}
