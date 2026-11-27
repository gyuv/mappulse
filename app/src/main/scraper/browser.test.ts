import { describe, expect, it } from "vitest";
import {
  acceptLangArg,
  honestUserAgent,
  identityContextOptions,
  parseProxy,
  redactProxy,
  systemChromePaths,
} from "./browser";

describe("honestUserAgent", () => {
  it("removes the headless marker and reduces the version like real Chrome", () => {
    expect(
      honestUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/151.0.7922.34 Safari/537.36"
      )
    ).toBe(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36"
    );
  });

  it("leaves an already-reduced Chrome UA unchanged", () => {
    const ua =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
    expect(honestUserAgent(ua)).toBe(ua);
  });
});

describe("parseProxy", () => {
  it("splits credentials out of the server URL", () => {
    expect(parseProxy("http://user:p%40ss@1.2.3.4:8080")).toEqual({
      server: "http://1.2.3.4:8080",
      username: "user",
      password: "p@ss",
    });
  });

  it("defaults bare host:port to http", () => {
    expect(parseProxy("10.0.0.1:3128")).toEqual({ server: "http://10.0.0.1:3128" });
  });

  it("accepts socks5 and normalises socks5h", () => {
    expect(parseProxy("socks5://u:p@h:1080").server).toBe("socks5://h:1080");
    expect(parseProxy("socks5h://h:1080").server).toBe("socks5://h:1080");
  });

  it("rejects unknown schemes without leaking credentials", () => {
    expect(() => parseProxy("ftp://u:secret@h:21")).toThrow(/ftp/);
    expect(() => parseProxy("ftp://u:secret@h:21")).not.toThrow(/secret/);
  });
});

describe("redactProxy", () => {
  it("hides credentials", () => {
    expect(redactProxy("http://user:pass@host:1")).toBe("http://***@host:1");
    expect(redactProxy("http://host:1")).toBe("http://host:1");
  });
});

describe("systemChromePaths", () => {
  it("returns platform-specific candidates", () => {
    expect(systemChromePaths("darwin")[0]).toContain("Google Chrome.app");
    expect(systemChromePaths("linux")).toContain("/usr/bin/google-chrome");
  });
});

describe("BrowserLaunchError", () => {
  it("says 'install Chrome' only when every browser is missing", async () => {
    const { BrowserLaunchError } = await import("./browser");
    const missing = new BrowserLaunchError([
      { flavor: "system-chrome", message: "Executable doesn't exist at /x", missing: true },
      { flavor: "headless-shell", message: "Executable doesn't exist at /y", missing: true },
    ]);
    expect(missing.allMissing).toBe(true);
    expect(missing.message).toMatch(/Install Google Chrome/);
  });

  it("surfaces the real reason when Chrome exists but fails to start", async () => {
    const { BrowserLaunchError } = await import("./browser");
    const err = new BrowserLaunchError([
      {
        flavor: "system-chrome",
        message: "Timeout 60000ms exceeded.\nCall log: …",
        missing: false,
      },
      { flavor: "headless-shell", message: "Executable doesn't exist at /y", missing: true },
    ]);
    expect(err.allMissing).toBe(false);
    expect(err.message).toBe("Could not start a browser: Google Chrome: Timeout 60000ms exceeded.");
  });
});

describe("search language", () => {
  it("sets Chrome's own language list for non-English jobs", () => {
    expect(acceptLangArg("de")).toBe("--accept-lang=de,en-US,en");
    expect(acceptLangArg("pt-BR")).toBe("--accept-lang=pt-BR,pt,en-US,en");
    expect(acceptLangArg("ar")).toBe("--accept-lang=ar,en-US,en");
  });

  it("leaves English jobs and junk input on the browser's own setting", () => {
    expect(acceptLangArg("en")).toBeNull();
    expect(acceptLangArg("en-GB")).toBeNull();
    expect(acceptLangArg(undefined)).toBeNull();
    expect(acceptLangArg("de --no-sandbox")).toBeNull();
  });

  it("never overrides locale per context (workers would disagree with the page)", () => {
    const opts = identityContextOptions({ browser: {} as never, userAgent: "UA" });
    expect(opts).not.toHaveProperty("locale");
    expect(opts.userAgent).toBe("UA");
  });
});
