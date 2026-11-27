import http from "http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { enrichWebsiteHttp } from "./http-enrich";
import {
  decodeCfEmail,
  deobfuscateEmails,
  extractFromHtml,
  looksLikeJsShell,
} from "./site-extract";

function cfEncode(email: string, key = 0x42): string {
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return hex(key) + [...Buffer.from(email, "utf8")].map((b) => hex(b ^ key)).join("");
}

describe("decodeCfEmail", () => {
  it("decodes Cloudflare-protected emails", () => {
    expect(decodeCfEmail(cfEncode("sales@acme-dental.ae"))).toBe("sales@acme-dental.ae");
  });
  it("rejects garbage", () => {
    expect(decodeCfEmail("zz")).toBe("");
    expect(decodeCfEmail("abc")).toBe("");
  });
});

describe("deobfuscateEmails", () => {
  it("handles [at]/(dot) styles", () => {
    expect(deobfuscateEmails("write to info [at] acme [dot] com today")).toEqual(["info@acme.com"]);
    expect(deobfuscateEmails("hello(at)shop(dot)co(dot)uk")).toEqual(["hello@shop.co.uk"]);
  });
});

describe("extractFromHtml", () => {
  const html = `<!doctype html><html><head>
    <meta name="description" content="Family dental clinic in Dubai Marina.">
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Dentist",
      "email":"mailto:front@smile.ae","telephone":"+971 4 555 1234",
      "sameAs":["https://www.instagram.com/smile.ae","https://example.org/x"]}]}</script>
    </head><body>
    <nav><a href="/contact-us">Contact</a><a href="/our-team/">Team</a><a href="https://facebook.com/smile">fb</a></nav>
    <a href="/cdn-cgi/l/email-protection#${cfEncode("hr@smile.ae")}">[email&#160;protected]</a>
    <span class="__cf_email__" data-cfemail="${cfEncode("ceo@smile.ae")}">[email protected]</span>
    <a href="mailto:Bookings@Smile.ae?subject=hi">book</a>
    <a href="tel:+97145559999">call</a>
    <p>Email us at info [at] smile [dot] ae.</p>
    <h3>Sara Al Mansoori</h3><h4>Founder</h4>
    <script>var x = "noise@sentry.io";</script>
    </body></html>`;
  const x = extractFromHtml(html, "https://smile.ae/");

  it("collects emails from every source and filters junk", () => {
    expect(x.emails.sort()).toEqual(
      ["bookings@smile.ae", "ceo@smile.ae", "front@smile.ae", "hr@smile.ae", "info@smile.ae"].sort()
    );
  });
  it("collects phones, socials, description and site links", () => {
    expect(x.phones.map((p) => p.replace(/\D/g, ""))).toEqual(
      expect.arrayContaining(["97145551234", "97145559999"])
    );
    expect(x.socials).toEqual(
      expect.arrayContaining(["https://www.instagram.com/smile.ae", "https://facebook.com/smile"])
    );
    expect(x.socials.some((s) => s.includes("example.org"))).toBe(false);
    expect(x.description).toBe("Family dental clinic in Dubai Marina.");
    expect(x.contactLinks).toContain("https://smile.ae/contact-us");
    expect(x.peopleLinks).toContain("https://smile.ae/our-team/");
  });
  it("pairs people with titles", () => {
    expect(x.people).toEqual([{ name: "Sara Al Mansoori", title: "Founder" }]);
  });
});

describe("email normalisation", () => {
  it("drops a www. host from email domains", () => {
    const x = extractFromHtml(`<a href="mailto:info@www.medcare.ae">m</a>`, "https://medcare.ae/");
    expect(x.emails).toEqual(["info@medcare.ae"]);
  });
});

describe("looksLikeJsShell", () => {
  it("flags script-only pages but not real content", () => {
    const shell = extractFromHtml(
      `<html><body><div id="root"></div><script src=a.js></script><script src=b.js></script><script src=c.js></script></body></html>`,
      "https://x.com/"
    );
    expect(looksLikeJsShell(shell)).toBe(true);
    const real = extractFromHtml(
      `<html><body><p>${"Real content. ".repeat(40)}</p></body></html>`,
      "https://x.com/"
    );
    expect(looksLikeJsShell(real)).toBe(false);
  });
});

describe("enrichWebsiteHttp (local server)", () => {
  let server: http.Server;
  let base = "";
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          `<html><body><p>${"Welcome to our clinic. ".repeat(20)}</p><a href="/contact">Contact</a></body></html>`
        );
      } else if (req.url === "/contact") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end(
          `<html><body><a href="mailto:hello@clinic.test">mail</a><a href="tel:+442079460958">tel</a></body></html>`
        );
      } else if (req.url === "/blocked") {
        res.writeHead(403, { "content-type": "text/html", server: "cloudflare" });
        res.end("Attention Required");
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => server.close());

  it("finds contact-page data without a browser", async () => {
    const r = await enrichWebsiteHttp(`${base}/`, { validateEmails: false });
    expect(r.needsBrowser).toBe(false);
    expect(r.data.emails).toEqual(["hello@clinic.test"]);
    expect(r.data.phones.map((p) => p.replace(/\D/g, ""))).toEqual(["442079460958"]);
    expect(r.pagesFetched).toBe(2);
  });

  it("asks for a browser on a Cloudflare wall", async () => {
    const r = await enrichWebsiteHttp(`${base}/blocked`, { validateEmails: false });
    expect(r).toMatchObject({ needsBrowser: true, reason: "bot-wall" });
  });
});
