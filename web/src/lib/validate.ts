import { formatCents, sumCents } from "./money";
import type { Receipt } from "./receipt";

export interface Check {
  label: string;
  expectedCents: number;
  actualCents: number;
  /** actual - expected */
  diffCents: number;
  ok: boolean;
}

export interface Validation {
  ok: boolean;
  checks: Check[];
  /** Item or discount ids worth a second look. */
  suspectIds: string[];
  /** Plain-language problems, for the banner and for re-asking the model. */
  messages: string[];
}

// Lines that are totals, not things anyone ordered. Models (and Tab) sometimes list them as items.
const NOT_AN_ITEM =
  /^\s*(sub\s*-?\s*total|total|tax|sales tax|tip|gratuity|balance( due)?|amount due|change|cash|visa|mastercard|amex|card|debit|credit)\b/i;

export function itemsNetCents(r: Receipt): number {
  return sumCents(r.items.map((i) => i.lineCents)) - sumCents(r.discounts.map((d) => d.cents));
}

export function repairRead(r: Receipt): Receipt {
  if (r.subtotalCents === null || itemsNetCents(r) === r.subtotalCents) return r;
  const items = sumCents(r.items.map((i) => i.lineCents));
  const fees = sumCents(r.fees.map((f) => f.cents));
  if (r.discounts.length > 0 && items === r.subtotalCents) return { ...r, discounts: [] };
  if (r.fees.length === 0) return r;
  if (r.discounts.length > 0 && items + fees === r.subtotalCents) return feesToItems({ ...r, discounts: [] });
  if (itemsNetCents(r) + fees === r.subtotalCents) return feesToItems(r);
  return r;
}

function feesToItems(r: Receipt): Receipt {
  const moved = r.fees.map((f) => ({ id: f.id, name: f.name, qty: 1, lineCents: f.cents, category: "other" as const, yTop: f.yTop, yBottom: f.yBottom }));
  return { ...r, items: [...r.items, ...moved], fees: [] };
}

export function validateReceipt(r: Receipt): Validation {
  const checks: Check[] = [];
  const messages: string[] = [];
  const suspects = new Set<string>();

  for (const item of r.items) {
    if (NOT_AN_ITEM.test(item.name) || NOT_AN_ITEM.test(item.printed ?? "")) {
      suspects.add(item.id);
      messages.push(`"${item.name}" looks like a total or payment line, not an item.`);
    }
  }

  const net = itemsNetCents(r);

  if (r.subtotalCents !== null) {
    const diff = net - r.subtotalCents;
    checks.push({ label: "Items add up to the subtotal", expectedCents: r.subtotalCents, actualCents: net, diffCents: diff, ok: diff === 0 });
    if (diff !== 0) {
      messages.push(
        `Items minus discounts add to ${formatCents(net)}, but the subtotal says ${formatCents(r.subtotalCents)} (${diff > 0 ? "over" : "under"} by ${formatCents(Math.abs(diff))}).`,
      );
      // A line whose amount equals the gap is the most likely culprit (extra, missing or doubled).
      for (const line of [...r.items.map((i) => ({ id: i.id, cents: i.lineCents })), ...r.discounts]) {
        if (line.cents === Math.abs(diff)) suspects.add(line.id);
      }
    }
  }

  if (r.totalCents !== null) {
    const base = r.subtotalCents ?? net;
    const extras = sumCents(r.taxes.map((t) => t.cents)) + sumCents(r.fees.map((f) => f.cents)) + (r.tipCents ?? 0);
    const computed = base + extras;
    const diff = computed - r.totalCents;
    // One cent of slack: some registers round tax per line.
    const ok = Math.abs(diff) <= 1;
    checks.push({ label: "Subtotal + tax + fees + tip = total", expectedCents: r.totalCents, actualCents: computed, diffCents: diff, ok });
    if (!ok) {
      let msg = `Subtotal + tax + fees + tip comes to ${formatCents(computed)}, but the total says ${formatCents(r.totalCents)} (${diff > 0 ? "over" : "under"} by ${formatCents(Math.abs(diff))}).`;
      if (diff < 0 && r.tipCents === null) {
        msg += ` If a tip was written in by hand, it may be ${formatCents(-diff)}.`;
      }
      messages.push(msg);
    }
  }

  return { ok: messages.length === 0, checks, suspectIds: [...suspects], messages };
}
