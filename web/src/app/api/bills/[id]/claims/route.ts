import { getBill, setClaim } from "@/lib/bills";
import { BadRequest, handle, intField, readJson, strField } from "@/lib/api";

// Claim or unclaim an item.
// { itemId, byId, roommateId, units }  units: null = even share, n = n of them, 0 = remove
// { itemId, byId, everyone: true }     split this item evenly between every roommate
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const body = await readJson(request);
    const itemId = strField(body, "itemId");
    const byId = intField(body, "byId");
    if (body.everyone === true) {
      await setClaim(id, { itemId, byId, everyone: true });
    } else {
      const units = body.units;
      if (units !== null && (typeof units !== "number" || !Number.isInteger(units) || units < 0 || units > 10_000)) {
        throw new BadRequest("Bad units.");
      }
      await setClaim(id, { itemId, byId, roommateId: intField(body, "roommateId"), units });
    }
    return Response.json({ bill: await getBill(id) });
  });
}
