import { z } from "zod";
import { dollarsToCents } from "./money";

// ---------- What the model returns (dollars, as printed on the receipt) ----------

const Band = {
  // Where the line sits on the photo, as a fraction of the image height (0 = top, 1 = bottom).
  y_top: z.number(),
  y_bottom: z.number(),
};

export const ModelReceiptSchema = z.object({
  merchant: z.string().nullable(),
  date: z.string().nullable(),
  items: z.array(
    z.object({
      name: z.string(),
      quantity: z.number(),
      unit_price: z.number().nullable(),
      line_total: z.number(),
      category: z.enum(["food", "drink", "alcohol", "household", "other"]),
      ...Band,
    }),
  ),
  discounts: z.array(z.object({ name: z.string(), amount: z.number(), ...Band })),
  subtotal: z.number().nullable(),
  taxes: z.array(z.object({ name: z.string(), amount: z.number() })),
  fees: z.array(z.object({ name: z.string(), amount: z.number() })),
  tip: z.number().nullable(),
  total: z.number().nullable(),
  notes: z.string(),
});

export type ModelReceipt = z.infer<typeof ModelReceiptSchema>;

// ---------- What the app works with (cents, editable) ----------

export type Category = ModelReceipt["items"][number]["category"];

export interface ItemLine {
  id: string;
  name: string;
  qty: number;
  lineCents: number;
  category: Category;
  yTop: number | null;
  yBottom: number | null;
}

export interface AmountLine {
  id: string;
  name: string;
  cents: number;
  yTop: number | null;
  yBottom: number | null;
}

export interface Receipt {
  merchant: string;
  date: string;
  items: ItemLine[];
  /** Stored as positive amounts; they are subtracted. */
  discounts: AmountLine[];
  subtotalCents: number | null;
  taxes: AmountLine[];
  /** Service charges, delivery fees, bag fees and the like. */
  fees: AmountLine[];
  tipCents: number | null;
  totalCents: number | null;
  notes: string;
}

let counter = 0;
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter}`;
}

function clampBand(top: number, bottom: number): { yTop: number | null; yBottom: number | null } {
  if (!Number.isFinite(top) || !Number.isFinite(bottom)) return { yTop: null, yBottom: null };
  const t = Math.min(Math.max(Math.min(top, bottom), 0), 1);
  const b = Math.min(Math.max(Math.max(top, bottom), 0), 1);
  return { yTop: t, yBottom: b };
}

export function fromModel(m: ModelReceipt): Receipt {
  return {
    merchant: m.merchant ?? "",
    date: m.date ?? "",
    items: m.items.map((it) => ({
      id: newId("i"),
      name: it.name,
      qty: it.quantity > 0 ? it.quantity : 1,
      lineCents: dollarsToCents(it.line_total),
      category: it.category,
      ...clampBand(it.y_top, it.y_bottom),
    })),
    discounts: m.discounts.map((d) => ({
      id: newId("d"),
      name: d.name,
      cents: Math.abs(dollarsToCents(d.amount)),
      ...clampBand(d.y_top, d.y_bottom),
    })),
    subtotalCents: m.subtotal === null ? null : dollarsToCents(m.subtotal),
    taxes: m.taxes.map((t) => ({ id: newId("t"), name: t.name, cents: Math.abs(dollarsToCents(t.amount)), yTop: null, yBottom: null })),
    fees: m.fees.map((f) => ({ id: newId("f"), name: f.name, cents: Math.abs(dollarsToCents(f.amount)), yTop: null, yBottom: null })),
    tipCents: m.tip === null ? null : Math.abs(dollarsToCents(m.tip)),
    totalCents: m.total === null ? null : dollarsToCents(m.total),
    notes: m.notes,
  };
}
