import { afterEach, describe, expect, it, vi } from "vitest";

const set = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));

import { POST } from "@/app/api/unlock/route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  set.mockReset();
});

async function post(body: string, headers: Record<string, string> = {}) {
  vi.useFakeTimers();
  const p = POST(new Request("http://t/api/unlock", { method: "POST", body, headers }));
  await vi.advanceTimersByTimeAsync(500);
  return p;
}

describe("unlock route", () => {
  it("sets the cookie for the right passcode", async () => {
    vi.stubEnv("HOUSE_PASSCODE", "secret");
    const res = await post(JSON.stringify({ passcode: "secret" }));
    expect(res.status).toBe(200);
    expect(set).toHaveBeenCalledWith("house", "secret", expect.objectContaining({ httpOnly: true }));
  });

  it("401 for a wrong passcode", async () => {
    vi.stubEnv("HOUSE_PASSCODE", "secret");
    expect((await post(JSON.stringify({ passcode: "nope" }))).status).toBe(401);
    expect(set).not.toHaveBeenCalled();
  });

  it("413 when Content-Length is over 1 KB", async () => {
    vi.stubEnv("HOUSE_PASSCODE", "secret");
    const res = await post(JSON.stringify({ passcode: "secret" }), { "content-length": "5000" });
    expect(res.status).toBe(413);
    expect(set).not.toHaveBeenCalled();
  });
});
