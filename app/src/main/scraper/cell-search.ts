/**
 * Single grid-cell search with explicit outcome classification and a
 * pluggable transport.
 *
 * Why this exists:
 *  - The old searchCellRaw collapsed every failure (block, consent wall, parse
 *    error, network error) into `[]`, indistinguishable from a genuinely empty
 *    cell, and retried empty cells as if they were network errors.
 *  - We need to compare two ways of sending the search request:
 *      "api"  — Playwright's APIRequestContext. Requests are issued from the
 *               Node driver, so Google sees a Node TLS fingerprint paired with
 *               a Chrome User-Agent.
 *      "page" — fetch() executed inside a real Chromium page that is already on
 *               google.com/maps, so the request carries Chrome's own TLS/H2
 *               fingerprint, cookies and client hints.
 *
 * Deliberately has no Electron imports so the standalone probe CLI can use it.
 */
import zlib from "zlib";
import type { APIRequestContext, Page } from "patchright";
import type { HttpSession } from "../plugins/types";
import { parseSearchResults, type Entry } from "./entry";
import { buildSearchUrl, MAX_RESULTS_PER_SEARCH } from "./search-job";

export type SearchTransportKind = "api" | "page" | "impit";

export type CellOutcome =
  | "ok" // parsed, ≥1 result
  | "empty" // parsed, genuinely no businesses in this cell
  | "consent" // EU consent wall instead of data
  | "rate_limited" // HTTP 429 / 503
  | "captcha" // /sorry/, reCAPTCHA, "unusual traffic"
  | "html" // some other HTML page instead of JSON
  | "parse_error" // looked like data but did not parse (layout change?)
  | "http_error" // other non-2xx
  | "network" // timeout / connection reset / fetch threw
  | "cancelled";

/** Outcomes that mean "Google is pushing back on this identity". */
export const BLOCK_OUTCOMES: ReadonlySet<CellOutcome> = new Set([
  "rate_limited",
  "captcha",
  "html",
]);

export interface RawResponse {
  status: number;
  body: string;
  /** Final URL after redirects, when known. */
  url?: string;
  retryAfterSec?: number;
}

export interface Classified {
  outcome: CellOutcome;
  entries: Entry[];
  detail?: string;
}

// ─── Classification (pure, unit-tested) ─────────────────────────────────────

const CONSENT_RE = /consent\.google\.|consent\.youtube\.|<form[^>]+action="[^"]*consent/i;
const CAPTCHA_RE =
  /\/sorry\/|unusual traffic|g-recaptcha|google\.com\/recaptcha|automated queries/i;

export function classifySearchResponse(res: RawResponse): Classified {
  const url = res.url ?? "";
  if (/\/sorry\//.test(url))
    return { outcome: "captcha", entries: [], detail: "redirected to /sorry/" };
  if (/consent\.google\./.test(url))
    return { outcome: "consent", entries: [], detail: "redirected to consent" };

  if (res.status === 429 || res.status === 503) {
    return { outcome: "rate_limited", entries: [], detail: `HTTP ${res.status}` };
  }

  const body = res.body ?? "";
  const head = body.slice(0, 4000);
  const trimmed = head.trimStart();
  const looksHtml = /^<!doctype|^<html/i.test(trimmed);

  if (CAPTCHA_RE.test(head))
    return { outcome: "captcha", entries: [], detail: "captcha markers in body" };
  if (CONSENT_RE.test(head))
    return { outcome: "consent", entries: [], detail: "consent markers in body" };
  if (res.status < 200 || res.status >= 300) {
    return { outcome: "http_error", entries: [], detail: `HTTP ${res.status}` };
  }
  if (looksHtml) return { outcome: "html", entries: [], detail: "HTML instead of JSON" };

  // Body is `)]}'` (anti-XSSI) on the first line, JSON after it.
  const nl = body.indexOf("\n");
  const json = nl === -1 ? "" : body.slice(nl + 1).trim();
  if (!json) return { outcome: "parse_error", entries: [], detail: "no JSON payload" };

  try {
    const entries = parseSearchResults(json);
    return { outcome: entries.length > 0 ? "ok" : "empty", entries };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // parseSearchResults throws these for structurally valid but empty lists.
    if (/Empty business list/i.test(msg)) return { outcome: "empty", entries: [] };
    return { outcome: "parse_error", entries: [], detail: msg };
  }
}

// ─── Transports ─────────────────────────────────────────────────────────────

export interface SearchTransport {
  readonly kind: SearchTransportKind;
  /** Prepare the session (cookies, consent). Safe to call again to re-warm. */
  warmUp(): Promise<void>;
  get(url: string, timeoutMs: number): Promise<RawResponse>;
}

/** Origin the search is sent to. Same-origin with the warmed page for "page". */
export const SEARCH_ORIGIN = "https://www.google.com";

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
    }),
  ]);
}

function parseRetryAfter(v: string | null | undefined): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return n;
  const date = Date.parse(v);
  return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : undefined;
}

/** Playwright APIRequestContext transport (the legacy behaviour). */
export function apiTransport(
  request: APIRequestContext,
  page: Page | null,
  hl: string
): SearchTransport {
  return {
    kind: "api",
    async warmUp() {
      // Same warm-up as "page" so the comparison isolates the transport, not
      // the cookies: both end up with the cookies the Maps homepage sets.
      if (page) await warmPage(page, hl);
    },
    async get(url, timeoutMs) {
      const res = await withTimeout(
        request.get(url, { timeout: timeoutMs }),
        timeoutMs + 1000,
        "api request"
      );
      return {
        status: res.status(),
        body: await res.text(),
        url: res.url(),
        retryAfterSec: parseRetryAfter(res.headers()["retry-after"]),
      };
    },
  };
}

/** fetch() inside a real Chromium page sitting on google.com/maps. */
export function pageTransport(page: Page, hl: string): SearchTransport {
  return {
    kind: "page",
    async warmUp() {
      await warmPage(page, hl);
    },
    async get(url, timeoutMs) {
      // If the page navigated away (crash, redirect to /sorry/), re-warm so the
      // fetch stays same-origin and carries the right cookies.
      if (!page.url().startsWith(`${SEARCH_ORIGIN}/maps`)) await warmPage(page, hl);
      const out = await withTimeout(
        page.evaluate(
          async ({ u, t }) => {
            const ctl = new AbortController();
            const timer = setTimeout(() => ctl.abort(), t);
            try {
              const r = await fetch(u, { credentials: "include", signal: ctl.signal });
              return {
                status: r.status,
                body: await r.text(),
                url: r.url,
                retryAfter: r.headers.get("retry-after"),
              };
            } finally {
              clearTimeout(timer);
            }
          },
          { u: url, t: timeoutMs }
        ),
        timeoutMs + 2000,
        "page fetch"
      );
      return {
        status: out.status,
        body: out.body,
        url: out.url,
        retryAfterSec: parseRetryAfter(out.retryAfter),
      };
    },
  };
}

/**
 * Browserless transport over an HTTP plugin session (impit): Chrome's TLS,
 * HTTP/2 and header fingerprint without a Chromium process. Stateless — the
 * tbm=map JSON path answers without cookies (plan §3 Phase 2) — so warm-up
 * only primes the connection pool.
 */
export function httpSessionTransport(
  session: HttpSession,
  hl: string,
  kind: SearchTransportKind = "impit"
): SearchTransport {
  const headers: Record<string, string> = {
    "Accept-Language": `${hl},en;q=0.8`,
    Referer: `${SEARCH_ORIGIN}/maps`,
  };
  return {
    kind,
    async warmUp() {
      await session
        .request(`${SEARCH_ORIGIN}/maps?hl=${encodeURIComponent(hl)}`, {
          headers,
          timeoutMs: 15_000,
          maxBytes: 64 * 1024,
        })
        .catch(() => {});
    },
    async get(url, timeoutMs) {
      const res = await session.request(url, { headers, timeoutMs, maxBytes: 16 * 1024 * 1024 });
      return {
        status: res.status,
        body: res.body,
        url: res.url,
        retryAfterSec: parseRetryAfter(res.headers.get("retry-after")),
      };
    },
  };
}

/** Navigate to Maps once so cookies are set and any consent wall is accepted. */
export async function warmPage(page: Page, hl: string): Promise<void> {
  await page.goto(`${SEARCH_ORIGIN}/maps?hl=${encodeURIComponent(hl)}`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  if (/consent\.google\./.test(page.url())) {
    // Reject/accept — either sets the consent cookie. Try common labels first,
    // then any submit button inside the consent form.
    const clicked = await page
      .locator(
        'button:has-text("Reject all"), button:has-text("Accept all"), form[action*="consent"] button'
      )
      .first()
      .click({ timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (clicked) {
      await page.waitForURL(/google\.[^/]+\/maps/, { timeout: 15000 }).catch(() => {});
    }
  }
}

// ─── One cell, with retry policy ────────────────────────────────────────────

export interface CellAttemptLog {
  attempt: number;
  outcome: CellOutcome;
  status: number;
  bytes: number;
  /** gzip size of the body, ≈ bytes a proxy bills (only with measureGzip). */
  gzipBytes?: number;
  latencyMs: number;
  results: number;
  detail?: string;
}

export interface CellSearchResult {
  outcome: CellOutcome;
  entries: Entry[];
  attempts: CellAttemptLog[];
  /** Raw body of the last failed attempt (truncated), for debugging. */
  failureSample?: string;
}

export interface CellSearchOptions {
  keyword: string;
  lat: number;
  lon: number;
  zoom: number;
  hl: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRetries?: number;
  /** Cooldown before retrying after a captcha/HTML block page. */
  blockCooldownMs?: number;
  /** Called before a cooldown so the UI can show it. */
  onWait?: (ms: number, reason: CellOutcome) => void;
  /** Search origin; defaults to SEARCH_ORIGIN (must match the warmed page for "page"). */
  origin?: string;
  /** Record gzip size per attempt (CPU cost; for the probe, not production scans). */
  measureGzip?: boolean;
}

/**
 * Resolve with the promise's value, or null as soon as the signal aborts, so
 * Pause/Stop never wait for a slow in-flight request (it finishes unobserved).
 */
export function abortable<T>(p: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (!signal) return p;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve, reject) => {
    const onAbort = () => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    );
  });
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

function jitter(ms: number): number {
  return Math.round(ms * (0.8 + Math.random() * 0.4));
}

export async function searchCell(
  transport: SearchTransport,
  o: CellSearchOptions
): Promise<CellSearchResult> {
  const timeoutMs = o.timeoutMs ?? 30000;
  const maxRetries = o.maxRetries ?? 3;
  const blockCooldown = o.blockCooldownMs ?? 60000;
  const url = buildSearchUrl({
    query: o.keyword,
    lat: o.lat,
    lon: o.lon,
    zoomLvl: o.zoom,
    radius: 0,
    hl: o.hl,
    count: MAX_RESULTS_PER_SEARCH,
    origin: o.origin ?? SEARCH_ORIGIN,
  });

  const attempts: CellAttemptLog[] = [];
  let failureSample: string | undefined;
  let consentRewarmed = false;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    if (o.signal?.aborted) return { outcome: "cancelled", entries: [], attempts };

    const started = Date.now();
    let res: RawResponse | null = null;
    let cls: Classified;
    try {
      res = await abortable(transport.get(url, timeoutMs), o.signal);
      if (!res) return { outcome: "cancelled", entries: [], attempts };
      cls = classifySearchResponse(res);
    } catch (err) {
      cls = {
        outcome: "network",
        entries: [],
        detail: err instanceof Error ? err.message : String(err),
      };
    }
    attempts.push({
      attempt,
      outcome: cls.outcome,
      status: res?.status ?? 0,
      bytes: res?.body.length ?? 0,
      ...(o.measureGzip && res ? { gzipBytes: zlib.gzipSync(res.body).length } : {}),
      latencyMs: Date.now() - started,
      results: cls.entries.length,
      detail: cls.detail,
    });

    if (cls.outcome === "ok" || cls.outcome === "empty") {
      return { outcome: cls.outcome, entries: cls.entries, attempts };
    }
    if (res && cls.outcome !== "network") failureSample = res.body.slice(0, 2000);

    const last = attempt > maxRetries;
    if (last) return { outcome: cls.outcome, entries: [], attempts, failureSample };

    switch (cls.outcome) {
      case "consent":
        // Not a block: accept the wall once and retry immediately.
        if (consentRewarmed) return { outcome: "consent", entries: [], attempts, failureSample };
        consentRewarmed = true;
        await transport.warmUp().catch(() => {});
        break;
      case "rate_limited": {
        const ms =
          res?.retryAfterSec != null
            ? Math.min(res.retryAfterSec * 1000, 10 * 60_000)
            : jitter(Math.min(5000 * 2 ** (attempt - 1), 60_000));
        o.onWait?.(ms, cls.outcome);
        await sleep(ms, o.signal);
        break;
      }
      case "captcha":
      case "html":
        o.onWait?.(blockCooldown, cls.outcome);
        await sleep(blockCooldown, o.signal);
        await transport.warmUp().catch(() => {});
        break;
      case "parse_error":
        // Retrying an unparseable payload won't help; surface it immediately.
        return { outcome: cls.outcome, entries: [], attempts, failureSample };
      default: {
        const ms = jitter(Math.min(1500 * 2 ** (attempt - 1), 12_000));
        await sleep(ms, o.signal);
      }
    }
  }
  return { outcome: "network", entries: [], attempts, failureSample };
}
