import { beforeEach, describe, expect, it, vi } from "vitest";

const scanReceipt = vi.hoisted(() => vi.fn());
vi.mock("@/lib/scan", () => {
  class ScanError extends Error {}
  return { scanReceipt, ScanError };
});

import { POST } from "@/app/api/scan/route";
import { ScanError } from "@/lib/scan";

function upload(file?: Blob, headers: Record<string, string> = {}) {
  const f = new FormData();
  if (file) f.set("photo", file, "r.jpg");
  return new Request("http://t/api/scan", { method: "POST", body: f, headers });
}

beforeEach(() => {
  scanReceipt.mockReset();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("scan route", () => {
  it("demo mode returns the sample receipt without calling the scanner", async () => {
    vi.stubEnv("RECEIPT_DEMO", "1");
    vi.useFakeTimers();
    const pending = POST(upload());
    await vi.advanceTimersByTimeAsync(1500);
    const body = await (await pending).json();
    expect(body.demo).toBe(true);
    expect(body.receipt.merchant).toBe("Lupe's Pizzeria");
    expect(scanReceipt).not.toHaveBeenCalled();
  });

  it("413 for a too-large Content-Length", async () => {
    const res = await POST(upload(new Blob(["x"], { type: "image/jpeg" }), { "content-length": String(6 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(scanReceipt).not.toHaveBeenCalled();
  });

  it("415 for a non-image", async () => {
    expect((await POST(upload(new Blob(["hi"], { type: "text/plain" })))).status).toBe(415);
  });

  it("400 for a missing photo", async () => {
    expect((await POST(upload())).status).toBe(400);
  });

  it("400 for a body that is not a form", async () => {
    const res = await POST(new Request("http://t/api/scan", { method: "POST", body: "x", headers: { "content-type": "text/plain" } }));
    expect(res.status).toBe(400);
  });

  it("passes a good photo to the (mocked) scanner", async () => {
    scanReceipt.mockResolvedValue({ receipt: { merchant: "X", items: [] }, attempts: 1 });
    const res = await POST(upload(new Blob(["img"], { type: "image/png" })));
    expect(res.status).toBe(200);
    expect(scanReceipt).toHaveBeenCalledWith(Buffer.from("img").toString("base64"), "image/png");
  });

  it("422 when the scan itself fails", async () => {
    scanReceipt.mockRejectedValue(new ScanError("unreadable"));
    expect((await POST(upload(new Blob(["img"], { type: "image/png" })))).status).toBe(422);
  });
});
