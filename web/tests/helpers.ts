import { sql } from "@/lib/db";
import type { ItemLine, Receipt } from "@/lib/receipt";

if (!/\/receipt_test(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("Tests must run against receipt_test");

export async function resetDb() {
  await sql`truncate claims, bills, roommates, item_names restart identity cascade`;
}

export function item(id: string, qty = 1, lineCents = 1000) {
  return { id, name: `Item ${id}`, qty, lineCents, category: "food" as const, yTop: null, yBottom: null };
}

export function receipt(items: ItemLine[] = [item("a"), item("b", 4, 2000)]): Receipt {
  return {
    merchant: "Test Cafe",
    date: "2026-11-28",
    items,
    discounts: [],
    subtotalCents: null,
    taxes: [],
    fees: [],
    tipCents: null,
    totalCents: null,
    notes: "",
  };
}

export const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

export function jsonReq(body: unknown, method = "POST", url = "http://t/api") {
  return new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

export async function addRoommates(...names: string[]) {
  const ids: number[] = [];
  for (const n of names) {
    const [r] = await sql<{ id: number }[]>`insert into roommates (name, color) values (${n}, '#000') returning id`;
    ids.push(r.id);
  }
  return ids;
}

export async function insertBill(payerId: number, code: string, status: "open" | "closed" = "open", r: Receipt = receipt()) {
  const [row] = await sql<{ id: string }[]>`
    insert into bills (code, payer_id, status, receipt) values (${code}, ${payerId}, ${status}, ${sql.json(r as never)}) returning id`;
  return row.id;
}
