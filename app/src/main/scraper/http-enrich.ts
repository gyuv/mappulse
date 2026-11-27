/**
 * Website enrichment over plain HTTP, falling back to a real browser only
 * when the site needs JavaScript or puts up a bot wall.
 *
 * Why: the old path opened a Chromium page for every lead's website, with
 * fixed 3 s + 1.5 s sleeps per page. Most small-business sites are static
 * HTML (WordPress, Squarespace, plain HTML), so a fetch + cheerio parse gets
 * the same data in a fraction of the time and memory. Websites are fetched
 * DIRECTLY (never through Google proxies): they don't block, and it saves
 * proxy bandwidth.
 */
import { Resolver } from "dns/promises";
import { extractFromHtml, looksLikeJsShell, type HtmlExtract } from "./site-extract";
import { classifyPhoneType, MAX_PEOPLE, normalizeUrl, type WebsiteData } from "./website-scraper";
import { nodeFetchClient } from "../plugins/http-clients";
import type { HttpSession } from "../plugins/types";

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const MAX_CONTACT_PAGES = 3;
const MAX_PEOPLE_PAGES = 2;

export type EnrichMethod = "http" | "browser" | "none";

export interface HttpEnrichResult {
  data: WebsiteData;
  /** True when HTTP couldn't see the content and a browser should try. */
  needsBrowser: boolean;
  reason?: "js-shell" | "bot-wall" | "http-error" | "network" | "not-html" | "bad-url";
  pagesFetched: number;
}

interface FetchedPage {
  url: string;
  status: number;
  html: string;
  botWall: boolean;
}

let defaultSession: HttpSession | null = null;
function nodeSession(): HttpSession {
  defaultSession ??= nodeFetchClient.createSession();
  return defaultSession;
}

async function fetchHtml(
  url: string,
  signal: AbortSignal | undefined,
  http: HttpSession
): Promise<FetchedPage | null> {
  // An already-aborted signal never fires "abort" again: check it up front.
  if (signal?.aborted) return null;
  try {
    const res = await http.request(url, {
      timeoutMs: FETCH_TIMEOUT_MS,
      maxBytes: MAX_BODY_BYTES,
      signal,
    });
    const server = (res.headers.get("server") ?? "").toLowerCase();
    const botWall =
      (res.status === 403 || res.status === 503 || res.status === 429) &&
      (server.includes("cloudflare") ||
        res.headers.has("cf-mitigated") ||
        server.includes("akamai") ||
        server.includes("ddos"));
    const type = res.headers.get("content-type") ?? "";
    const ok = res.status >= 200 && res.status < 300;
    if (!/text\/html|application\/xhtml|text\/plain/i.test(type) && ok) {
      return { url: res.url, status: res.status, html: "", botWall: false };
    }
    return { url: res.url, status: res.status, html: res.body, botWall };
  } catch {
    return null;
  }
}

// ─── Email domain validation (MX / A) ───────────────────────────────────────

const domainCache = new Map<string, Promise<boolean>>();
/** Short DNS timeout: the default resolver retries for tens of seconds. */
const resolver = new Resolver({ timeout: 2500, tries: 2 });

/**
 * Does this email domain accept mail? Per RFC 5321 a domain with no MX falls
 * back to its A/AAAA record. Only a definite "domain does not exist / has no
 * records" answer returns false; DNS outages keep the email (fail open).
 */
export function emailDomainAcceptsMail(domain: string): Promise<boolean> {
  const key = domain.toLowerCase();
  let p = domainCache.get(key);
  if (!p) {
    p = (async () => {
      const definitelyMissing = (err: unknown) => {
        const code = (err as { code?: string }).code;
        return code === "ENOTFOUND" || code === "ENODATA" || code === "NXDOMAIN";
      };
      try {
        const mx = await resolver.resolveMx(key);
        if (mx.length > 0) return true;
      } catch (err) {
        if (!definitelyMissing(err)) return true;
      }
      try {
        const a = await resolver.resolve4(key);
        return a.length > 0;
      } catch (err) {
        return !definitelyMissing(err);
      }
    })();
    domainCache.set(key, p);
  }
  return p;
}

async function filterDeliverable(emails: string[]): Promise<string[]> {
  const checks = await Promise.all(
    emails.map((e) => emailDomainAcceptsMail(e.split("@")[1] ?? ""))
  );
  return emails.filter((_, i) => checks[i]);
}

// ─── Main entry ─────────────────────────────────────────────────────────────

function emptyData(): WebsiteData {
  return { emails: [], phones: [], socials: [], description: "", people: [], phoneType: "unknown" };
}

function merge(into: WebsiteData, x: HtmlExtract): void {
  const add = (arr: string[], vals: string[], norm: (s: string) => string) => {
    const seen = new Set(arr.map(norm));
    for (const v of vals)
      if (!seen.has(norm(v))) {
        seen.add(norm(v));
        arr.push(v);
      }
  };
  add(into.emails, x.emails, (s) => s.toLowerCase());
  add(into.phones, x.phones, (s) => s.replace(/\D/g, ""));
  add(into.socials, x.socials, (s) => s.toLowerCase().replace(/\/+$/, ""));
  if (!into.description && x.description) into.description = x.description;
  const names = new Set(into.people.map((p) => p.name.toLowerCase()));
  for (const p of x.people)
    if (!names.has(p.name.toLowerCase())) {
      names.add(p.name.toLowerCase());
      into.people.push(p);
    }
}

export async function enrichWebsiteHttp(
  websiteUrl: string,
  opts: {
    skipSubpages?: boolean;
    signal?: AbortSignal;
    validateEmails?: boolean;
    /** HTTP plugin session (node fetch by default, impit for Chrome TLS). */
    http?: HttpSession;
  } = {}
): Promise<HttpEnrichResult> {
  const data = emptyData();
  const http = opts.http ?? nodeSession();
  const url = normalizeUrl(websiteUrl);
  if (!url) return { data, needsBrowser: false, reason: "bad-url", pagesFetched: 0 };

  const home = await fetchHtml(url, opts.signal, http);
  // Down / DNS failure / timeout: a browser would fail the same way, so don't
  // waste a browser page (measured: dead sites cost 10 s HTTP + 5 s browser).
  if (!home) return { data, needsBrowser: false, reason: "network", pagesFetched: 0 };
  if (home.botWall) return { data, needsBrowser: true, reason: "bot-wall", pagesFetched: 1 };
  if (home.status >= 400)
    return {
      data,
      needsBrowser: home.status >= 500 || home.status === 403,
      reason: "http-error",
      pagesFetched: 1,
    };
  if (!home.html) return { data, needsBrowser: false, reason: "not-html", pagesFetched: 1 };

  const homeX = extractFromHtml(home.html, home.url);
  if (looksLikeJsShell(homeX))
    return { data, needsBrowser: true, reason: "js-shell", pagesFetched: 1 };
  merge(data, homeX);
  let pages = 1;

  // Contact pages: the #1 source of business emails. Fetch in parallel.
  const contact = homeX.contactLinks.slice(0, opts.skipSubpages ? 1 : MAX_CONTACT_PAGES);
  const people = opts.skipSubpages
    ? []
    : homeX.peopleLinks.filter((l) => !contact.includes(l)).slice(0, MAX_PEOPLE_PAGES);
  const subpages = await Promise.all(
    [...contact, ...people].map((u) => fetchHtml(u, opts.signal, http))
  );
  for (const p of subpages) {
    if (!p || !p.html || p.status >= 400) continue;
    pages++;
    merge(data, extractFromHtml(p.html, p.url));
  }

  if (opts.validateEmails !== false && data.emails.length > 0) {
    data.emails = await filterDeliverable(data.emails);
  }
  data.emails = data.emails.slice(0, 5);
  data.phones = data.phones.slice(0, 3);
  data.socials = data.socials.slice(0, 6);
  data.people = data.people.slice(0, MAX_PEOPLE);
  data.phoneType = data.phones.length > 0 ? classifyPhoneType(data.phones[0]!) : "unknown";
  return { data, needsBrowser: false, pagesFetched: pages };
}
