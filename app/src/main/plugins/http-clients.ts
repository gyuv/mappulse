/**
 * HTTP client plugins.
 *
 *  - "node"  — Node's built-in fetch (undici). Fast and dependency-free, but
 *              its TLS/HTTP2 handshake is Node's, not Chrome's: a site that
 *              fingerprints the handshake sees "Node pretending to be Chrome".
 *  - "impit" — Apify's impit (Rust core, Apache-2.0). Reproduces Chrome's
 *              TLS ClientHello, HTTP/2 settings and header order, and sends a
 *              matching Chrome header set, so UA ↔ TLS ↔ H2 tell one story
 *              (plan §0 principle 2). Supports http/https/socks proxies.
 */
import type {
  HttpClientPlugin,
  HttpRequestOptions,
  HttpResponse,
  HttpSession,
  PluginStatus,
} from "./types";
import { resolveOptional } from "./optional-module";

const DEFAULT_MAX_BYTES = 3 * 1024 * 1024;

/** A desktop Chrome UA consistent with the TLS Node can't fake. */
export const NODE_FALLBACK_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

/** Read a fetch-style body with a byte cap so a huge page can't stall a worker. */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null | undefined,
  maxBytes: number
): Promise<string> {
  if (!body) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    chunks.push(value);
    if (received > maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

/** Merge an external abort signal with a timeout into one controller. */
function linkedAbort(signal: AbortSignal | undefined, timeoutMs: number) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error(`timed out after ${timeoutMs}ms`)), timeoutMs);
  const onAbort = () => ctl.abort(signal?.reason);
  if (signal?.aborted) ctl.abort(signal.reason);
  else signal?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: ctl.signal,
    done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    },
  };
}

// ─── node ───────────────────────────────────────────────────────────────────

export const nodeFetchClient: HttpClientPlugin = {
  meta: {
    id: "node",
    kind: "http-client",
    name: "Node fetch",
    description:
      "Built-in HTTP client. Fastest to start, but its TLS handshake is Node's, so fingerprinting sites can tell it is not Chrome.",
    licence: "MIT",
    platforms: ["darwin", "win32", "linux"],
  },
  status: () => ({ available: true }),
  createSession(o = {}): HttpSession {
    if (o.proxyUrl)
      throw new Error(
        "The Node fetch client does not support proxies; use impit for proxied HTTP."
      );
    return {
      impersonates: false,
      async request(url: string, r: HttpRequestOptions = {}): Promise<HttpResponse> {
        const link = linkedAbort(r.signal, r.timeoutMs ?? 10_000);
        try {
          const res = await fetch(url, {
            method: r.method ?? "GET",
            headers: { ...NODE_FALLBACK_HEADERS, ...r.headers },
            body: r.body,
            redirect: "follow",
            signal: link.signal,
          });
          return {
            status: res.status,
            url: res.url,
            headers: res.headers,
            body: await readCapped(res.body, r.maxBytes ?? DEFAULT_MAX_BYTES),
          };
        } finally {
          link.done();
        }
      },
    };
  },
};

// ─── impit ──────────────────────────────────────────────────────────────────

interface ImpitModule {
  Impit: new (o: {
    browser?: "chrome" | "firefox";
    proxyUrl?: string;
    timeout?: number | null;
    followRedirects?: boolean;
    maxRedirects?: number;
    http3?: boolean;
  }) => {
    fetch(
      url: string,
      init?: {
        method?: "GET" | "POST";
        headers?: Record<string, string>;
        body?: string;
        timeout?: number | null;
        signal?: AbortSignal;
      }
    ): Promise<{
      status: number;
      url: string;
      headers: Headers;
      body: ReadableStream<Uint8Array> | null;
      text(): Promise<string>;
    }>;
  };
}

let impitModule: ImpitModule | null = null;
function loadImpit(): ImpitModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- native addon, loaded lazily so a missing prebuild can't crash startup
  impitModule ??= require("impit") as ImpitModule;
  return impitModule;
}

export function impitStatus(): PluginStatus {
  if (!resolveOptional("impit"))
    return { available: false, reason: "The impit package is not installed." };
  try {
    loadImpit();
    return { available: true };
  } catch (err) {
    return {
      available: false,
      reason: `impit's native module failed to load on this platform: ${
        err instanceof Error ? err.message.split("\n")[0] : String(err)
      }`,
    };
  }
}

export const impitClient: HttpClientPlugin = {
  meta: {
    id: "impit",
    kind: "http-client",
    name: "impit (Chrome TLS impersonation)",
    description:
      "Sends requests with Chrome's TLS, HTTP/2 and header fingerprint, so the connection matches the User-Agent. Supports http, https and socks5 proxies.",
    licence: "Apache-2.0",
    homepage: "https://github.com/apify/impit",
    platforms: ["darwin", "win32", "linux"],
  },
  status: impitStatus,
  createSession(o = {}): HttpSession {
    const { Impit } = loadImpit();
    const client = new Impit({
      browser: "chrome",
      followRedirects: true,
      maxRedirects: 10,
      ...(o.proxyUrl ? { proxyUrl: o.proxyUrl } : {}),
    });
    return {
      impersonates: true,
      async request(url: string, r: HttpRequestOptions = {}): Promise<HttpResponse> {
        const timeoutMs = r.timeoutMs ?? 10_000;
        const link = linkedAbort(r.signal, timeoutMs);
        try {
          // impit supplies Chrome's own UA and header order; only pass extras
          // the caller explicitly needs (Accept-Language, Referer, …).
          const res = await client.fetch(url, {
            method: r.method ?? "GET",
            ...(r.headers ? { headers: r.headers } : {}),
            ...(r.body !== undefined ? { body: r.body } : {}),
            timeout: timeoutMs,
            signal: link.signal,
          });
          return {
            status: res.status,
            url: res.url,
            headers: res.headers,
            body: await readCapped(res.body, r.maxBytes ?? DEFAULT_MAX_BYTES),
          };
        } finally {
          link.done();
        }
      },
    };
  },
};

export const HTTP_CLIENTS: readonly HttpClientPlugin[] = [nodeFetchClient, impitClient];
