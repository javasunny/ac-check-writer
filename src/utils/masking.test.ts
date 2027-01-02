import { describe, expect, it } from "vitest";
import { maskAccountNumber, maskApiKey, maskSsn } from "./masking";

describe("masking helpers", () => {
  it("masks API keys showing prefix and suffix with asterisks", () => {
    expect(maskApiKey("")).toBe("");
    expect(maskApiKey("   ")).toBe("");
    expect(maskApiKey("12345678")).toBe("********");
    expect(maskApiKey("abc")).toBe("***");
    expect(maskApiKey("123456789")).toBe("12****89");
    expect(maskApiKey("123456789012")).toBe("12****12");
    expect(maskApiKey("AIzaSyD1234567890example9f2A")).toBe("AIza****9f2A");
    expect(maskApiKey("  sk-proj-abcdef1234567x9Q  ")).toBe("sk-p****7x9Q");
  });

  it("masks account numbers and SSNs", () => {
    expect(maskAccountNumber("")).toBe("");
    expect(maskAccountNumber("123")).toBe("•••");
    expect(maskAccountNumber("1234567890")).toBe("••••7890");
    expect(maskSsn("")).toBe("");
    expect(maskSsn("123-45-6789")).toBe("***-**-6789");
  });
});
