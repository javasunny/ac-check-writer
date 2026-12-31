import { describe, expect, it } from "vitest";
import { isValidAbaRouting } from "./abaChecksum";

describe("isValidAbaRouting", () => {
  it("accepts valid 9-digit US bank routing numbers", () => {
    expect(isValidAbaRouting("021000021")).toBe(true); // JPMorgan Chase
    expect(isValidAbaRouting("071000013")).toBe(true); // JPMorgan Chase IL
    expect(isValidAbaRouting("121000358")).toBe(true); // Bank of America CA
  });

  it("rejects numbers failing the 3-7-1 checksum", () => {
    expect(isValidAbaRouting("021000022")).toBe(false);
    expect(isValidAbaRouting("123456789")).toBe(false);
  });

  it("rejects malformed inputs", () => {
    expect(isValidAbaRouting("")).toBe(false);
    expect(isValidAbaRouting("02100002")).toBe(false);
    expect(isValidAbaRouting("0210000210")).toBe(false);
    expect(isValidAbaRouting("02100-0021")).toBe(false);
    expect(isValidAbaRouting("02100002A")).toBe(false);
    expect(isValidAbaRouting(" 021000021")).toBe(false);
  });
});
