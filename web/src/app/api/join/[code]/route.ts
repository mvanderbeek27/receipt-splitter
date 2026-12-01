import { findOpenBillByCode } from "@/lib/bills";
import { fail, handle } from "@/lib/api";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    if (!/^[A-Za-z]{4}$/.test(code)) return fail(400, "A share code is 4 letters.");
    return Response.json({ id: await findOpenBillByCode(code) });
  });
}
