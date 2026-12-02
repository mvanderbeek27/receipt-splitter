import { deleteBill, getBill, getBillVersion, updateReceipt } from "@/lib/bills";
import { BadRequest, handle, intField, readJson } from "@/lib/api";
import { learnNamesQuietly } from "@/lib/names";
import { ReceiptSchema } from "@/lib/receipt";

// Phones poll this every few seconds with ?v=<version they have>; unchanged answers are tiny.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const have = Number(new URL(request.url).searchParams.get("v"));
    if (Number.isInteger(have) && have > 0 && (await getBillVersion(id)) === have) {
      return Response.json({ unchanged: true, version: have });
    }
    return Response.json({ bill: await getBill(id) });
  });
}

// The payer edits the receipt: { editorId, receipt }
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const body = await readJson(request);
    const parsed = ReceiptSchema.safeParse(body.receipt);
    if (!parsed.success) throw new BadRequest("The receipt has bad or missing fields.");
    await updateReceipt(id, intField(body, "editorId"), parsed.data);
    await learnNamesQuietly(parsed.data);
    return Response.json({ bill: await getBill(id) });
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const body = await readJson(request);
    await deleteBill(id, intField(body, "editorId"));
    return new Response(null, { status: 204 });
  });
}
