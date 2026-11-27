/**
 * Proxy utilities — health-checking, rotation and randomized pacing.
 * Ported from desktop/proxy.go.
 */
import { request } from "patchright";
import { parseProxy, type ProxyConfig } from "./browser";

// ─── Proxy health-checking ───────────────────────────────────────────────────

/** Outcome of checking one proxy, so the UI can say *why* a proxy was dropped. */
export interface ProxyCheck {
  proxy: string;
  ok: boolean;
  reason?: "bad-format" | "auth" | "blocked" | "unreachable";
  latencyMs?: number;
}

/**
 * Test every proxy concurrently and return only the ones that can
 * successfully reach Google, preserving the original order.
 * Dead proxies are dropped so the scraper does not waste retries on them.
 */
export async function filterHealthyProxies(
  proxies: string[],
  timeoutMs = 12000
): Promise<string[]> {
  const checks = await checkProxies(proxies, timeoutMs);
  return checks.filter((c) => c.ok).map((c) => c.proxy);
}

export async function checkProxies(proxies: string[], timeoutMs = 12000): Promise<ProxyCheck[]> {
  return Promise.all(proxies.map((p) => checkProxy(p, timeoutMs)));
}

/**
 * Check one proxy through the same stack the scraper uses (Playwright's
 * request client), over HTTPS, with credentials passed properly. This works
 * for http, https and socks5 proxies alike. The old check sent a plain-HTTP
 * request without Proxy-Authorization, so every socks5 proxy was rejected and
 * a 407 (auth required) counted as healthy.
 */
export async function checkProxy(raw: string, timeoutMs = 12000): Promise<ProxyCheck> {
  let proxy: ProxyConfig;
  try {
    proxy = parseProxy(raw);
  } catch {
    return { proxy: raw, ok: false, reason: "bad-format" };
  }

  const started = Date.now();
  const ctx = await request.newContext({ proxy, timeout: timeoutMs, ignoreHTTPSErrors: false });
  try {
    const res = await ctx.get("https://www.google.com/generate_204", { maxRedirects: 0 });
    const status = res.status();
    const latencyMs = Date.now() - started;
    if (status === 204) return { proxy: raw, ok: true, latencyMs };
    if (status === 407) return { proxy: raw, ok: false, reason: "auth", latencyMs };
    // 302 to /sorry/, 403, 429: the exit IP is already flagged by Google.
    return { proxy: raw, ok: false, reason: "blocked", latencyMs };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { proxy: raw, ok: false, reason: /407|auth/i.test(msg) ? "auth" : "unreachable" };
  } finally {
    await ctx.dispose().catch(() => {});
  }
}

// ─── Proxy rotation ──────────────────────────────────────────────────────────

/**
 * Round-robin proxy rotator. Each call to `next()` returns the next proxy in
 * the list, cycling back to the start after the last one. This spreads
 * requests across multiple IPs so no single proxy is hammered.
 *
 * Returns `null` when constructed with an empty list (direct connection).
 */
export class ProxyRotator {
  private readonly proxies: string[];
  private index = 0;

  constructor(proxies: string[]) {
    this.proxies = proxies;
  }

  /** Return the next proxy server string, or null for direct connection. */
  next(): string | null {
    if (this.proxies.length === 0) return null;
    const proxy = this.proxies[this.index % this.proxies.length]!;
    this.index++;
    return proxy;
  }

  /** Number of proxies in the rotation pool. */
  get size(): number {
    return this.proxies.length;
  }
}

// ─── Randomized pacing ───────────────────────────────────────────────────────

/**
 * Returns a random delay in [minMs, maxMs).
 * If maxMs <= minMs, returns minMs (fixed delay).
 */
export function randomDelay(minMs: number, maxMs: number): number {
  if (maxMs <= minMs) return minMs;
  return minMs + Math.floor(Math.random() * (maxMs - minMs));
}

/**
 * Sleep for a random duration between min and max seconds.
 * Used to pace searches so traffic looks more human.
 */
export async function pacedDelay(minSec: number, maxSec: number): Promise<void> {
  const ms = randomDelay(minSec * 1000, maxSec * 1000);
  return new Promise((resolve) => setTimeout(resolve, ms));
}
