/**
 * MCP over stdio, for clients that launch servers as a subprocess (Claude
 * Desktop, Cursor). Reads the same ~/.mappulse databases as the app.
 * Read + export only: starting a scan needs the app's engine — for that,
 * enable the HTTP server in Settings → Plugins → MCP while the app is open.
 *
 * The SQLite binding is compiled for Electron, so run it with Electron's
 * Node (the app binary itself):
 *
 *   ELECTRON_RUN_AS_NODE=1 "<app executable>" "<resources>/app.asar/dist/main/mcp-cli.js"
 *
 * Settings → Plugins → MCP shows the exact command for this install.
 *
 * stdout carries the protocol: nothing else may print to it.
 */
import os from "os";
import path from "path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PluginSettingsStore } from "./plugins/settings";
import { JobStore } from "./store/jobs";
import { ScanStore } from "./store/scan-store";
import { createMcpServer } from "./mcp/tools";

async function main(): Promise<void> {
  // Anything that logs to stdout would corrupt the JSON-RPC stream.
  // eslint-disable-next-line no-console -- redirecting, not logging
  console.log = console.error;
  const dataDir =
    process.env.MAPPULSE_DATA_DIR ||
    process.env.GMAPS_DATA_DIR ||
    path.join(os.homedir(), ".mappulse");
  const jobs = new JobStore(path.join(dataDir, "jobs.db"));
  const places = new ScanStore(path.join(dataDir, "scan.db"));
  // No keychain outside Electron: encrypted secrets read as empty, so remote
  // exporters need the app's HTTP server (or re-entering them) — file exports work.
  const settings = new PluginSettingsStore(path.join(dataDir, "plugins.json"));
  let version = "0.0.0";
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- read our own version
    version = (require("../../package.json") as { version: string }).version;
  } catch {
    /* packaged layouts differ; version is cosmetic */
  }
  const server = createMcpServer({
    jobs,
    places,
    exportDir: path.join(dataDir, "exports"),
    exporterConfig: (id) => settings.exporterConfig(id),
    version,
  });
  await server.connect(new StdioServerTransport());
  const shutdown = () => {
    jobs.close();
    places.close();
    process.exit(0);
  };
  process.stdin.on("close", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
