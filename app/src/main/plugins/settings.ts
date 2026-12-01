/**
 * Plugin settings, persisted as JSON in ~/.gmaps-scraper/plugins.json.
 *
 * Exporter secrets (tokens, service-account keys) are encrypted with the OS
 * keychain via Electron's safeStorage when the caller provides a cipher, and
 * never sent back to the renderer: it receives SECRET_MASK instead, and
 * saving SECRET_MASK keeps the stored value. The file itself is 0600.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { clampConcurrency } from "../scraper/slot-queue";
import { EXPORTERS } from "./registry";
import type { ExporterConfig } from "./types";

export const SECRET_MASK = "••••••••";

export type SearchTransportSetting = "api" | "page" | "impit";

export interface ExporterSettings {
  config: ExporterConfig;
  /** Run this exporter automatically when a job completes. */
  autoOnComplete: boolean;
}

export interface McpSettings {
  /** Serve MCP over HTTP on 127.0.0.1 while the app is open. */
  enabled: boolean;
  port: number;
  /** Bearer token clients must send. */
  token: string;
  /** Allow agents to start, pause, resume and cancel scans (not just read). */
  allowControl: boolean;
}

export interface PluginSettings {
  /** Engine for Google identities (warm-up, place pages, the page transport). */
  googleBrowser: string;
  /** Engine for JavaScript-only business websites during enrichment. */
  enrichBrowser: string;
  /** HTTP client for website enrichment. */
  enrichHttp: string;
  /** Default search transport for new jobs. */
  searchTransport: SearchTransportSetting;
  exporters: Record<string, ExporterSettings>;
  mcp: McpSettings;
  /**
   * How many scans may run at the same time (1 to 8). The rest wait in line.
   * Each scan drives its own browser, so more at once means a heavier load
   * and an earlier push-back from Google.
   */
  maxConcurrentJobs: number;
}

export interface Cipher {
  encrypt(plain: string): string;
  decrypt(stored: string): string;
}

export function newToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function defaultSettings(): PluginSettings {
  return {
    googleBrowser: "patchright-chrome",
    enrichBrowser: "patchright-chrome",
    enrichHttp: "node",
    searchTransport: "api",
    exporters: {},
    mcp: { enabled: false, port: 7823, token: newToken(), allowControl: true },
    maxConcurrentJobs: 1,
  };
}

function secretKeys(exporterId: string): Set<string> {
  const e = EXPORTERS.find((x) => x.meta.id === exporterId);
  return new Set(e?.configFields.filter((f) => f.type === "secret").map((f) => f.key) ?? []);
}

const ENC = "enc:";

/**
 * Keeps settings in their stored form (exporter secrets sealed) and opens a
 * secret only when it is actually used — saving a new one or running an
 * export. The OS keychain can block on a permission prompt, so nothing on the
 * startup path (engine settings, MCP server) may touch it.
 *
 * The MCP bearer token is the exception: it is needed at launch to start the
 * server, so it lives in the owner-only (0600) settings file, like Jupyter's
 * token, rather than behind the keychain.
 */
export class PluginSettingsStore {
  private stored: PluginSettings | null = null;

  constructor(
    private readonly file: string,
    private readonly cipher: Cipher | null = null
  ) {}

  private seal(v: string): string {
    if (!this.cipher || !v) return v;
    try {
      return ENC + this.cipher.encrypt(v);
    } catch {
      return v; // no keychain available: the 0600 file is the protection
    }
  }

  private open(v: string): string {
    if (!v.startsWith(ENC)) return v;
    if (!this.cipher) return "";
    try {
      return this.cipher.decrypt(v.slice(ENC.length));
    } catch {
      return ""; // keychain changed: the user re-enters the secret
    }
  }

  private load(): PluginSettings {
    if (this.stored) return this.stored;
    const base = defaultSettings();
    let raw: Partial<PluginSettings> = {};
    try {
      raw = JSON.parse(fs.readFileSync(this.file, "utf-8")) as Partial<PluginSettings>;
    } catch {
      /* first run or unreadable: defaults */
    }
    const s: PluginSettings = {
      ...base,
      ...raw,
      mcp: { ...base.mcp, ...raw.mcp },
      exporters: raw.exporters ?? {},
      maxConcurrentJobs: clampConcurrency(raw.maxConcurrentJobs),
    };
    const fresh = !raw.mcp?.token || raw.mcp.token.startsWith(ENC);
    if (fresh) s.mcp.token = newToken();
    this.stored = s;
    if (fresh) this.write(s); // persist the generated token
    return s;
  }

  private write(s: PluginSettings): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2), { encoding: "utf-8", mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /**
   * Settings without opening any secret (exporter secrets stay sealed and must
   * not be used). Safe on the startup path: never touches the keychain.
   */
  getPublic(): PluginSettings {
    return structuredClone(this.load());
  }

  /** One exporter's config with its secrets opened, for running an export. */
  exporterConfig(id: string): ExporterConfig {
    const config = { ...(this.load().exporters[id]?.config ?? {}) };
    for (const k of secretKeys(id)) {
      const v = config[k];
      if (typeof v === "string") config[k] = this.open(v);
    }
    return config;
  }

  /** Everything with secrets opened (tests and tooling). */
  get(): PluginSettings {
    const s = this.getPublic();
    for (const id of Object.keys(s.exporters)) s.exporters[id]!.config = this.exporterConfig(id);
    return s;
  }

  /** Settings for the renderer: secrets replaced by SECRET_MASK (or ""). */
  getMasked(): PluginSettings {
    const s = this.getPublic();
    s.mcp.token = SECRET_MASK;
    for (const [id, ex] of Object.entries(s.exporters))
      for (const k of secretKeys(id))
        if (typeof ex.config[k] === "string") ex.config[k] = ex.config[k] ? SECRET_MASK : "";
    return s;
  }

  /** Merge a patch from the renderer; SECRET_MASK keeps the stored secret. */
  update(patch: Partial<PluginSettings>): PluginSettings {
    const cur = this.load();
    const next: PluginSettings = {
      ...cur,
      ...patch,
      mcp: { ...cur.mcp, ...patch.mcp, token: cur.mcp.token },
      exporters: { ...cur.exporters },
      maxConcurrentJobs: clampConcurrency(patch.maxConcurrentJobs ?? cur.maxConcurrentJobs),
    };
    for (const [id, ex] of Object.entries(patch.exporters ?? {})) {
      const prev = cur.exporters[id]?.config ?? {};
      const config: ExporterConfig = { ...ex.config };
      for (const k of secretKeys(id)) {
        const v = config[k];
        if (v === SECRET_MASK) config[k] = prev[k];
        else if (typeof v === "string") config[k] = this.seal(v);
      }
      next.exporters[id] = { autoOnComplete: !!ex.autoOnComplete, config };
    }
    this.stored = next;
    this.write(next);
    return this.getMasked();
  }

  regenerateMcpToken(): string {
    const s = this.load();
    s.mcp.token = newToken();
    this.write(s);
    return s.mcp.token;
  }
}
