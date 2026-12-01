import { getBill, updateSettings } from "@/lib/bills";
import { BadRequest, handle, intField, readJson } from "@/lib/api";

const TIP_PCTS = [0, 50, 100];

// The payer changes bill settings: { editorId, birthdayIds?: number[], alcoholTipPct?: 0 | 50 | 100 }
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const body = await readJson(request);
    const settings: { birthdayIds?: number[]; alcoholTipPct?: number } = {};
    if (body.birthdayIds !== undefined) {
      const ids = body.birthdayIds;
      if (!Array.isArray(ids) || ids.length > 50 || !ids.every((n) => Number.isInteger(n) && n > 0 && n <= 2_147_483_647)) throw new BadRequest("Bad birthday list.");
      settings.birthdayIds = [...new Set(ids as number[])];
    }
    if (body.alcoholTipPct !== undefined) {
      if (!TIP_PCTS.includes(body.alcoholTipPct as number)) throw new BadRequest("Alcohol tip must be 0, 50 or 100.");
      settings.alcoholTipPct = body.alcoholTipPct as number;
    }
    if (Object.keys(settings).length === 0) throw new BadRequest("Nothing to change.");
    await updateSettings(id, intField(body, "editorId"), settings);
    return Response.json({ bill: await getBill(id) });
  });
}
