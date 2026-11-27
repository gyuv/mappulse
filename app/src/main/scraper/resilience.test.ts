import { describe, expect, it } from "vitest";
import { detectBlockFromUrl } from "./resilience";

describe("detectBlockFromUrl", () => {
  it("flags Google sorry / rate-limit pages", () => {
    expect(detectBlockFromUrl("https://www.google.com/sorry/index?continue=xyz")).toBe("captcha");
    expect(detectBlockFromUrl("https://www.google.com/recaptcha/api2/anchor")).toBe("captcha");
    expect(detectBlockFromUrl("https://maps.google.com/?q=x#unusual+traffic")).toBe("captcha");
  });

  it("is case-insensitive", () => {
    expect(detectBlockFromUrl("https://WWW.GOOGLE.COM/SORRY/index")).toBe("captcha");
  });

  it("passes normal search and maps URLs", () => {
    expect(detectBlockFromUrl("https://www.google.com/maps/search/cafes/@25.2,55.2,15z")).toBe(
      "none"
    );
    expect(detectBlockFromUrl("https://www.google.com/maps/place/Some+Business/")).toBe("none");
    expect(detectBlockFromUrl("about:blank")).toBe("none");
  });
});
