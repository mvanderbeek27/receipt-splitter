import { addRoommate, listRoommates, updateRoommate } from "@/lib/bills";
import { handle, intField, readJson, strField, venmoField } from "@/lib/api";

export async function GET() {
  return handle(async () => Response.json({ roommates: await listRoommates() }));
}

// Add a roommate: { name, venmo? }
export async function POST(request: Request) {
  return handle(async () => {
    const body = await readJson(request);
    const roommate = await addRoommate(strField(body, "name", 30), venmoField(body.venmo));
    return Response.json({ roommate }, { status: 201 });
  });
}

// Change a roommate's Venmo: { id, venmo }
export async function PATCH(request: Request) {
  return handle(async () => {
    const body = await readJson(request);
    await updateRoommate(intField(body, "id"), venmoField(body.venmo));
    return Response.json({ ok: true });
  });
}
