import { describe, expect, it } from "vitest";
import { identityFile, identityKey } from "./identity";

describe("identity files", () => {
  it("uses 'direct' when there is no proxy", () => {
    expect(identityKey(null)).toBe("direct");
  });

  it("is stable per exit and never contains credentials", () => {
    const a = identityFile("/tmp/x", identityKey("http://user:secret@1.2.3.4:8080"));
    const b = identityFile("/tmp/x", identityKey("http://user:secret@1.2.3.4:8080"));
    const c = identityFile("/tmp/x", identityKey("http://user:secret@5.6.7.8:8080"));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toMatch(/secret|user|1\.2\.3\.4/);
    expect(a).toMatch(/identity-[0-9a-f]{16}\.json$/);
  });
});
