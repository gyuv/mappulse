import { describe, expect, it } from "vitest";
import {
  friendlyUpdateError,
  isSignatureError,
  needsManualInstall,
  releasePageUrl,
} from "./update-links";

describe("releasePageUrl", () => {
  it("links to the release for a version, with or without a leading v", () => {
    expect(releasePageUrl("2.4.1")).toBe(
      "https://github.com/userisaziz/google-maps-leads-scraper/releases/tag/v2.4.1"
    );
    expect(releasePageUrl("v2.5.0")).toContain("/tag/v2.5.0");
    expect(releasePageUrl("2.5.0-beta.1")).toContain("/tag/v2.5.0-beta.1");
  });

  it("falls back to the latest release for a missing or odd version, never building a URL from it", () => {
    const latest = "https://github.com/userisaziz/google-maps-leads-scraper/releases/latest";
    expect(releasePageUrl()).toBe(latest);
    expect(releasePageUrl("")).toBe(latest);
    expect(releasePageUrl("latest")).toBe(latest);
    expect(releasePageUrl("../../evil")).toBe(latest);
    expect(releasePageUrl("2.4.1/../x")).toBe(latest);
  });
});

describe("needsManualInstall", () => {
  it("is true only on macOS, where unsigned updates cannot be installed", () => {
    expect(needsManualInstall("darwin")).toBe(true);
    expect(needsManualInstall("win32")).toBe(false);
    expect(needsManualInstall("linux")).toBe(false);
  });
});

describe("signature errors", () => {
  const real =
    "Code signature at URL file:///Users/x/Library/Caches/com.gosom.gmaps-scraper.ShipIt/update.abc/Google%20Maps%20Leads%20Scraper.app/ did not pass validation: code has no resources but signature indicates they must be present";

  it("recognises the macOS refusal", () => {
    expect(isSignatureError(real)).toBe(true);
    expect(isSignatureError("code has no resources")).toBe(true);
    expect(isSignatureError("net::ERR_INTERNET_DISCONNECTED")).toBe(false);
  });

  it("explains it in plain words and passes other errors through unchanged", () => {
    expect(friendlyUpdateError(real)).toMatch(/not code-signed/);
    expect(friendlyUpdateError(real)).not.toContain("ShipIt");
    expect(friendlyUpdateError("net::ERR_INTERNET_DISCONNECTED")).toBe(
      "net::ERR_INTERNET_DISCONNECTED"
    );
  });
});
