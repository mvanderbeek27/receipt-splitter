import { createBill, listBills } from "@/lib/bills";
import { BadRequest, fail, handle } from "@/lib/api";
import { learnNamesQuietly } from "@/lib/names";
import { ReceiptSchema } from "@/lib/receipt";

const MAX_PHOTO = 3 * 1024 * 1024;

export async function GET() {
  return handle(async () => Response.json({ bills: await listBills() }));
}

// Share a reviewed receipt: multipart { receipt: JSON string, payerId, photo? (JPEG) }
export async function POST(request: Request) {
  return handle(async () => {
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_PHOTO + 512 * 1024) return fail(413, "That photo is too large.");
    const form = await request.formData().catch(() => {
      throw new BadRequest("Expected a form upload.");
    });

    const payerId = Number(form.get("payerId"));
    if (!Number.isInteger(payerId) || payerId < 1) throw new BadRequest("Pick who paid.");

    let raw: unknown;
    try {
      raw = JSON.parse(String(form.get("receipt") ?? ""));
    } catch {
      throw new BadRequest("The receipt wasn't valid JSON.");
    }
    const parsed = ReceiptSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequest("The receipt has bad or missing fields.");

    let photo: Buffer | null = null;
    let photoType: string | null = null;
    const file = form.get("photo");
    if (file instanceof Blob && file.size > 0) {
      if (file.size > MAX_PHOTO) return fail(413, "That photo is too large.");
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return fail(415, "The photo must be a JPEG, PNG or WebP.");
      photo = Buffer.from(await file.arrayBuffer());
      photoType = file.type;
    }

    const bill = await createBill(payerId, parsed.data, photo, photoType);
    await learnNamesQuietly(parsed.data);
    return Response.json(bill, { status: 201 });
  });
}
