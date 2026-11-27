/**
 * HTML → lead intelligence, without a browser.
 *
 * Mirrors the browser extractor in website-scraper.ts (same regexes, hints and
 * validation) but runs on raw HTML with cheerio, and adds sources the browser
 * path missed:
 *   - Cloudflare email obfuscation (`data-cfemail`, `/cdn-cgi/l/email-protection#…`)
 *   - schema.org JSON-LD (`email`, `telephone`, `sameAs`, `description`)
 *   - "name [at] domain [dot] com" style obfuscation
 *
 * Pure (no network), so it is fully unit-testable.
 */
import * as cheerio from "cheerio";
import type { Person } from "./entry";
import {
  CONTACT_PATH_HINTS,
  dedupePhones,
  dedupeValidEmails,
  EMAIL_REGEX,
  isPersonName,
  matchTitle,
  pairPeopleWithTitles,
  PEOPLE_PATH_HINTS,
  PHONE_REGEX,
  SOCIAL_DOMAINS,
  type TextCandidate,
} from "./website-scraper";

export interface HtmlExtract {
  emails: string[];
  phones: string[];
  socials: string[];
  description: string;
  contactLinks: string[];
  peopleLinks: string[];
  people: Person[];
  /** Visible text length — tiny values on a script-heavy page mean "needs JS". */
  textLength: number;
  scriptCount: number;
}

/** Decode Cloudflare's email obfuscation: first byte is the XOR key. */
export function decodeCfEmail(hex: string): string {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2 !== 0) return "";
  const key = parseInt(hex.slice(0, 2), 16);
  const bytes: number[] = [];
  for (let i = 2; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16) ^ key);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return "";
  }
}

/** "info [at] acme [dot] com" / "info(at)acme(dot)com" → "info@acme.com". */
export function deobfuscateEmails(text: string): string[] {
  const re =
    /([a-z0-9._%+-]+)\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\})\s*([a-z0-9-]+(?:(?:\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*|\.)[a-z0-9-]+)+)/gi;
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    const domain = m[2]!
      .replace(/\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*/gi, ".")
      .replace(/\s+/g, "");
    out.push(`${m[1]}@${domain}`.toLowerCase());
  }
  return out;
}

function resolve(href: string, base: string): string | null {
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}

function isSocial(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return SOCIAL_DOMAINS.some((d) => host === d || host.endsWith("." + d));
  } catch {
    return false;
  }
}

/** Walk JSON-LD (objects, arrays, @graph) collecting contact fields. */
function collectJsonLd(
  node: unknown,
  acc: { emails: string[]; phones: string[]; socials: string[]; description: string }
): void {
  if (Array.isArray(node)) {
    for (const n of node) collectJsonLd(n, acc);
    return;
  }
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  const str = (v: unknown): string[] =>
    typeof v === "string"
      ? [v]
      : Array.isArray(v)
        ? v.filter((x): x is string => typeof x === "string")
        : [];
  for (const e of str(o.email)) acc.emails.push(e.replace(/^mailto:/i, ""));
  for (const t of str(o.telephone)) acc.phones.push(t);
  for (const s of str(o.sameAs)) if (isSocial(s)) acc.socials.push(s);
  if (!acc.description && typeof o.description === "string") acc.description = o.description;
  for (const v of Object.values(o)) if (v && typeof v === "object") collectJsonLd(v, acc);
}

export function extractFromHtml(html: string, pageUrl: string): HtmlExtract {
  const $ = cheerio.load(html);
  const emails: string[] = [];
  const phones: string[] = [];
  const socials: string[] = [];
  const contactLinks: string[] = [];
  const peopleLinks: string[] = [];
  let origin = "";
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    /* keep empty */
  }

  // JSON-LD first: the most structured source.
  const ld = {
    emails: [] as string[],
    phones: [] as string[],
    socials: [] as string[],
    description: "",
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      collectJsonLd(JSON.parse($(el).text()), ld);
    } catch {
      /* malformed JSON-LD is common; ignore */
    }
  });
  emails.push(...ld.emails);
  phones.push(...ld.phones);
  socials.push(...ld.socials);

  // Cloudflare-protected emails.
  $("[data-cfemail]").each((_, el) => {
    const decoded = decodeCfEmail($(el).attr("data-cfemail") ?? "");
    if (decoded) emails.push(decoded);
  });
  $('a[href*="/cdn-cgi/l/email-protection#"]').each((_, el) => {
    const hex = ($(el).attr("href") ?? "").split("#")[1] ?? "";
    const decoded = decodeCfEmail(hex);
    if (decoded) emails.push(decoded);
  });

  $("a[href^='mailto:' i]").each((_, el) => {
    const v = ($(el).attr("href") ?? "")
      .replace(/^mailto:/i, "")
      .split("?")[0]!
      .trim();
    if (v.includes("@")) emails.push(decodeURIComponent(v));
  });
  $("[data-email], [data-mail], [data-contact], [data-contact-email]").each((_, el) => {
    for (const attr of ["data-email", "data-mail", "data-contact", "data-contact-email"]) {
      const v = $(el).attr(attr);
      if (v && v.includes("@")) emails.push(v.trim());
    }
  });
  $("a[href^='tel:' i]").each((_, el) => {
    const v = ($(el).attr("href") ?? "").replace(/^tel:/i, "").trim();
    if (v) phones.push(decodeURIComponent(v));
  });

  const scriptCount = $("script").length;
  $("script, style, noscript, template, svg").remove();
  // Join text nodes with spaces: cheerio's .text() glues adjacent elements
  // together ("…ae.</p><h3>Sara" → "ae.Sara"), corrupting emails/phones.
  const bodyText = $("body")
    .find("*")
    .addBack()
    .contents()
    .filter((_, n) => n.nodeType === 3) // Node.TEXT_NODE
    .map((_, n) => $(n).text())
    .get()
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  emails.push(...(bodyText.match(new RegExp(EMAIL_REGEX.source, "g")) ?? []));
  emails.push(...deobfuscateEmails(bodyText));
  for (const raw of bodyText.match(new RegExp(PHONE_REGEX.source, "g")) ?? []) {
    const digits = raw.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) phones.push(raw.trim());
  }

  // Links: socials + contact/people pages on the same site.
  const seenContact = new Set<string>();
  const seenPeople = new Set<string>();
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    if (!href || href.startsWith("#") || /^(javascript|mailto|tel):/i.test(href)) return;
    const abs = resolve(href, pageUrl);
    if (!abs) return;
    if (/^https?:/.test(abs) && isSocial(abs)) {
      socials.push(abs);
      return;
    }
    if (!origin || !abs.startsWith(origin)) return;

    const pathPart = new URL(abs).pathname.toLowerCase();
    const last = pathPart.split("/").filter(Boolean).pop() ?? "";
    const text = $(el).text().trim().toLowerCase();
    const matches = (hints: string[]) =>
      hints.some(
        (h) =>
          last === h ||
          last.startsWith(h + "-") ||
          last.startsWith(h + ".") ||
          pathPart.includes(`/${h}/`)
      ) || hints.some((h) => text === h || text === `${h} us`);
    const clean = abs.split("#")[0]!;
    if (matches(CONTACT_PATH_HINTS) && !seenContact.has(clean)) {
      seenContact.add(clean);
      contactLinks.push(clean);
    }
    if (matches(PEOPLE_PATH_HINTS) && !seenPeople.has(clean)) {
      seenPeople.add(clean);
      peopleLinks.push(clean);
    }
  });

  // Description: meta → og → JSON-LD → first meaningful paragraph.
  let description =
    $("meta[name='description' i]").attr("content")?.trim() ||
    $("meta[property='og:description' i]").attr("content")?.trim() ||
    ld.description.trim() ||
    "";
  if (!description) {
    $("p").each((_, el) => {
      const t = $(el).text().replace(/\s+/g, " ").trim();
      if (t.length > 40 && t.length < 500) {
        description = t;
        return false;
      }
      return undefined;
    });
  }

  // People: same heuristic as the browser path, on headings/bold/dl text.
  const candidates: TextCandidate[] = [];
  let pos = 0;
  $("h1, h2, h3, h4, strong, b, dt, dd").each((_, el) => {
    pos++;
    const t = $(el).text().replace(/\s+/g, " ").trim();
    if (t && t.length <= 60) candidates.push({ text: t, position: pos });
  });
  const names = candidates.filter((c) => isPersonName(c.text));
  const titles: TextCandidate[] = [];
  for (const c of candidates) {
    const title = matchTitle(c.text);
    if (title) titles.push({ text: title, position: c.position });
  }

  return {
    emails: dedupeValidEmails(emails),
    phones: dedupePhones(phones),
    socials: [...new Set(socials.map((s) => s.replace(/\/+$/, "")))].slice(0, 8),
    description: description.slice(0, 500),
    contactLinks: contactLinks.slice(0, 6),
    peopleLinks: peopleLinks.slice(0, 6),
    people: pairPeopleWithTitles(names, titles),
    textLength: bodyText.length,
    scriptCount,
  };
}

/**
 * Heuristic: the page is a client-rendered shell (React/Vue/Wix app) whose
 * content only exists after JavaScript runs, so an HTTP fetch saw nothing.
 */
export function looksLikeJsShell(
  x: Pick<HtmlExtract, "textLength" | "scriptCount" | "emails" | "phones">
): boolean {
  if (x.emails.length > 0 || x.phones.length > 0) return false;
  return x.textLength < 250 && x.scriptCount >= 3;
}
