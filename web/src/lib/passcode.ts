// The household passcode. Phones send it once to /api/unlock, which sets a long-lived cookie;
// src/proxy.ts checks that cookie on every /api request (so <img> photo requests work too).

export const PASSCODE_COOKIE = "house";

/** Constant-time string compare that works in any runtime. */
export function sameSecret(given: string, expected: string): boolean {
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) {
    diff |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/** True when the request may use the API. Unset passcode is allowed only outside production. */
export function passcodeAccepted(cookieValue: string | undefined): boolean {
  const expected = process.env.HOUSE_PASSCODE;
  if (!expected) return process.env.NODE_ENV !== "production";
  return sameSecret(cookieValue ?? "", expected);
}
