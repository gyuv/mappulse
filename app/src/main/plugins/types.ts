/**
 * Plugin contracts. Every swappable piece of the scraper — how HTTP requests
 * are sent, which browser runs, where leads are exported — implements one of
 * these interfaces and declares its own metadata (licence, platforms, whether
 * it needs an extra binary), so the UI only offers what can actually run here.
 *
 * Electron-free: the probe CLI and the MCP stdio server import these too.
 */
import type { Browser } from "patchright";
import type { Entry } from "../scraper/entry";

export type PluginKind = "http-client" | "browser-engine" | "exporter";

export type Platform = "darwin" | "win32" | "linux";

export interface PluginMeta {
  /** Stable id stored in settings and job data, e.g. "impit". */
  id: string;
  kind: PluginKind;
  name: string;
  description: string;
  /** SPDX id (or a short note for proprietary binaries). */
  licence: string;
  /** Upstream project, shown in Settings. */
  homepage?: string;
  /** Platforms the plugin can run on. */
  platforms: readonly Platform[];
}

export interface PluginStatus {
  /** Can be selected and used right now. */
  available: boolean;
  /** Why not, in a sentence the user can act on. */
  reason?: string;
}

export interface Plugin {
  readonly meta: PluginMeta;
  /** Cheap check (no network, no launches): is the package/binary present? */
  status(): PluginStatus;
}

// ─── HTTP clients ───────────────────────────────────────────────────────────

export interface HttpResponse {
  status: number;
  /** Final URL after redirects. */
  url: string;
  headers: { get(name: string): string | null; has(name: string): boolean };
  /** Body as text, already capped at `maxBytes`. */
  body: string;
}

export interface HttpRequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Stop reading after this many bytes (default 3 MB). */
  maxBytes?: number;
  method?: "GET" | "POST";
  body?: string;
}

/** One HTTP identity: a connection pool with a fixed fingerprint (and proxy). */
export interface HttpSession {
  request(url: string, opts?: HttpRequestOptions): Promise<HttpResponse>;
  /** True when the client sends its own browser-consistent headers. */
  readonly impersonates: boolean;
  close?(): void;
}

export interface HttpClientPlugin extends Plugin {
  /** Create a session. `proxyUrl` is `scheme://user:pass@host:port`. */
  createSession(o?: { proxyUrl?: string }): HttpSession;
}

// ─── Browser engines ────────────────────────────────────────────────────────

/** What a browser engine is used for. */
export type BrowserRole =
  /** Google identities: Maps warm-up, place pages, the "page" transport. */
  | "google"
  /** Rendering JavaScript-only business websites during enrichment. */
  | "enrich";

export interface EngineLaunchOptions {
  headless?: boolean;
  proxy?: { server: string; username?: string; password?: string };
  /** Locale of the target area (Accept-Language, navigator.languages). */
  locale?: string;
}

export interface EngineBrowser {
  /**
   * A Playwright-API browser. Engines built on playwright-core (Camoufox) return structurally identical objects; they are typed as
   * Patchright's Browser so the rest of the engine stays unchanged.
   */
  browser: Browser;
  /** Engine id, e.g. "patchright-chrome". */
  engine: string;
  /** Human label of the concrete build, e.g. "system-chrome" or "camoufox 135". */
  flavor: string;
  /** The browser's own UA (headless marker removed). */
  userAgent: string;
  /** The engine sets its own fingerprint: don't override UA/viewport per context. */
  managesFingerprint: boolean;
  /** Close the browser and anything the engine spawned (child processes). */
  close(): Promise<void>;
}

export interface InstallProgress {
  /** prepare: resolving the build · download: bytes flowing · unpack: verify + extract. */
  phase: "prepare" | "download" | "unpack" | "done";
  received: number;
  /** 0 when the size isn't known yet. */
  total: number;
}

/** A plugin whose binary is downloaded by the user, in the app, on demand. */
export interface InstallablePlugin {
  readonly installable: true;
  /** Shown on the download button before the real size is known. */
  readonly installSizeHint: string;
  install(onProgress: (p: InstallProgress) => void): Promise<void>;
  uninstall(): Promise<void>;
}

export interface BrowserEnginePlugin extends Plugin, Partial<InstallablePlugin> {
  readonly roles: readonly BrowserRole[];
  launch(o: EngineLaunchOptions): Promise<EngineBrowser>;
}

// ─── Exporters ──────────────────────────────────────────────────────────────

export type ConfigFieldType = "text" | "secret" | "url" | "textarea" | "boolean" | "number";

export interface ConfigField {
  key: string;
  label: string;
  type: ConfigFieldType;
  required?: boolean;
  placeholder?: string;
  help?: string;
  default?: string | number | boolean;
}

export type ExporterConfig = Record<string, string | number | boolean | undefined>;

/** Leads to export, read in pages so a 100k-lead job never sits in memory. */
export interface LeadSource {
  jobId: string;
  jobName: string;
  total: number;
  batches(size: number): AsyncIterable<Entry[]>;
}

export interface ExportContext {
  config: ExporterConfig;
  /** Destination file for file exporters (chosen by the user). */
  filePath?: string;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Injected for tests; defaults to global fetch. */
  fetch?: typeof fetch;
}

export interface ExportResult {
  exported: number;
  /** File path, sheet URL, "HubSpot", … — where the leads went. */
  location: string;
  /** Rows the destination rejected, with reasons (first few only). */
  errors?: string[];
}

export interface ExporterPlugin extends Plugin {
  /** "file" exporters need a save dialog; "remote" ones need config. */
  readonly target: "file" | "remote";
  readonly fileExtension?: string;
  readonly configFields: readonly ConfigField[];
  /** Validate config before a run; returns a user-facing error or null. */
  validate(config: ExporterConfig): string | null;
  export(source: LeadSource, ctx: ExportContext): Promise<ExportResult>;
}

export type AnyPlugin = HttpClientPlugin | BrowserEnginePlugin | ExporterPlugin;

/** Serialisable view of a plugin for the renderer and MCP. */
export interface PluginInfo extends PluginMeta {
  status: PluginStatus;
  roles?: readonly BrowserRole[];
  /** Can be downloaded and removed from inside the app. */
  installable?: boolean;
  installSizeHint?: string;
  target?: "file" | "remote";
  fileExtension?: string;
  configFields?: readonly ConfigField[];
}

export function currentPlatform(): Platform {
  const p = process.platform;
  return p === "darwin" || p === "win32" ? p : "linux";
}

export function platformStatus(meta: PluginMeta): PluginStatus | null {
  return meta.platforms.includes(currentPlatform())
    ? null
    : {
        available: false,
        reason: `Not available on ${currentPlatform()} (supports ${meta.platforms.join(", ")}).`,
      };
}
