import { afterEach, describe, expect, it, vi } from "vitest";
import { passcodeAccepted, sameSecret } from "./passcode";

afterEach(() => vi.unstubAllEnvs());

describe("sameSecret", () => {
  it("accepts equal strings and rejects different ones", () => {
    expect(sameSecret("pizza", "pizza")).toBe(true);
    expect(sameSecret("pizzA", "pizza")).toBe(false);
    expect(sameSecret("", "pizza")).toBe(false);
    expect(sameSecret("pizza!", "pizza")).toBe(false);
    expect(sameSecret("pizz", "pizza")).toBe(false);
  });
});

describe("passcodeAccepted", () => {
  it("unset passcode is allowed outside production", () => {
    vi.stubEnv("HOUSE_PASSCODE", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(passcodeAccepted(undefined)).toBe(true);
  });

  it("unset passcode is refused in production", () => {
    vi.stubEnv("HOUSE_PASSCODE", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(passcodeAccepted(undefined)).toBe(false);
    expect(passcodeAccepted("anything")).toBe(false);
  });

  it("checks the cookie against a set passcode", () => {
    vi.stubEnv("HOUSE_PASSCODE", "secret");
    expect(passcodeAccepted("secret")).toBe(true);
    expect(passcodeAccepted("wrong")).toBe(false);
    expect(passcodeAccepted(undefined)).toBe(false);
  });
});
