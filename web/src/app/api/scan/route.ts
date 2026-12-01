import Anthropic from "@anthropic-ai/sdk";
import { timingSafeEqual } from "node:crypto";
import { fromModel, ModelReceiptSchema } from "@/lib/receipt";
import { scanReceipt, ScanError } from "@/lib/scan";
import { validateReceipt } from "@/lib/validate";
import sample from "@/lib/sample-receipt.json";

// A Haiku read plus one possible re-ask can take a while.
export const maxDuration = 60;

const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type ImageType = (typeof TYPES)[number];

function passcodeOk(request: Request): boolean {
  const expected = process.env.HOUSE_PASSCODE;
  // Unset is allowed only in local development; a deploy without it stays locked.
  if (!expected) return process.env.NODE_ENV !== "production";
  const given = request.headers.get("x-house-passcode") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function fail(status: number, error: string) {
  return Response.json({ error }, { status });
}

export async function POST(request: Request) {
  if (!passcodeOk(request)) return fail(401, "Wrong or missing household passcode.");

  // Demo mode: no API key needed, returns a canned read of public/sample-receipt.png.
  if (process.env.RECEIPT_DEMO === "1") {
    await new Promise((r) => setTimeout(r, 1200));
    const receipt = fromModel(ModelReceiptSchema.parse(sample));
    return Response.json({ receipt, validation: validateReceipt(receipt), attempts: 1, demo: true });
  }

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES + 64 * 1024) return fail(413, "That photo is too large.");

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail(400, "Expected a photo upload.");
  }
  const photo = form.get("photo");
  if (!(photo instanceof Blob)) return fail(400, "No photo was sent.");
  if (photo.size > MAX_BYTES) return fail(413, "That photo is too large.");
  if (!TYPES.includes(photo.type as ImageType)) return fail(415, "Send a JPEG, PNG, WebP or GIF photo.");

  const base64 = Buffer.from(await photo.arrayBuffer()).toString("base64");

  try {
    const result = await scanReceipt(base64, photo.type as ImageType);
    return Response.json(result);
  } catch (error) {
    if (error instanceof ScanError) return fail(422, error.message);
    if (error instanceof Anthropic.AuthenticationError) return fail(500, "The server's Anthropic API key is missing or wrong.");
    if (error instanceof Anthropic.RateLimitError) return fail(429, "Too many scans at once. Try again in a minute.");
    if (error instanceof Anthropic.APIError) return fail(502, `The receipt reader had a problem (${error.status}). Try again.`);
    console.error("scan failed", error);
    return fail(500, "Something went wrong reading the receipt.");
  }
}
