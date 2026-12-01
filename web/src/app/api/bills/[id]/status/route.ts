import { getBill, setStatus } from "@/lib/bills";
import { BadRequest, handle, intField, readJson } from "@/lib/api";

// The payer closes or reopens the bill: { editorId, status: "open" | "closed" }
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const body = await readJson(request);
    if (body.status !== "open" && body.status !== "closed") throw new BadRequest("Status must be open or closed.");
    await setStatus(id, intField(body, "editorId"), body.status);
    return Response.json({ bill: await getBill(id) });
  });
}
