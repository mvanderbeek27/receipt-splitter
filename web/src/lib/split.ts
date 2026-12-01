import { sumCents } from "./money";
import type { Receipt } from "./receipt";

// Who owes what. Everything is whole cents, and every split uses largest-remainder rounding,
// so the shares (plus anything unclaimed) always add up exactly to the receipt.

export interface Claim {
  itemId: string;
  roommateId: number;
  /** null = an even share with the other null claimers; n = n of the item's quantity. */
  units: number | null;
}

export interface PersonLine {
  itemId: string;
  name: string;
  cents: number;
  /** "1/3", "4 of 12", or "" for the whole item. */
  portion: string;
}

export interface PersonShare {
  roommateId: number;
  lines: PersonLine[];
  itemsCents: number;
  discountCents: number;
  taxCents: number;
  feesCents: number;
  tipCents: number;
  totalCents: number;
}

export interface Split {
  people: PersonShare[];
  /** The part of the bill nobody has claimed yet, with its share of tax, fees and tip. */
  unclaimedTotalCents: number;
  unclaimedItemIds: string[];
  /** Items whose claimed units add up to more than the quantity. */
  overclaimedItemIds: string[];
  grandTotalCents: number;
}

/**
 * Split `amount` in proportion to `weights` (non-negative). The parts always sum to `amount`.
 * Leftover cents go to the largest fractional remainders; ties go to the earlier index.
 * If every weight is zero, the whole amount goes to `fallbackIndex`.
 */
export function allocate(amount: number, weights: number[], fallbackIndex = weights.length - 1): number[] {
  const w = weights.map((x) => (x > 0 ? x : 0));
  const total = w.reduce((a, b) => a + b, 0);
  const parts = new Array<number>(w.length).fill(0);
  if (w.length === 0) return parts;
  if (total === 0) {
    parts[fallbackIndex] = amount;
    return parts;
  }
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  const exact = w.map((x) => (abs * x) / total);
  let given = 0;
  exact.forEach((e, i) => {
    parts[i] = Math.floor(e);
    given += parts[i];
  });
  const order = exact
    .map((e, i) => ({ i, rem: e - Math.floor(e) }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; k < abs - given; k++) parts[order[k % order.length].i] += 1;
  return parts.map((p) => p * sign);
}

export interface SplitOptions {
  /** How much alcohol counts when splitting the tip: 100 = like food (default), 0 = no tip on drinks. */
  alcoholTipPct?: number;
}

export function splitBill(receipt: Receipt, claims: Claim[], roommateIds: number[], options: SplitOptions = {}): Split {
  const ids = [...roommateIds];
  const index = new Map(ids.map((id, i) => [id, i]));
  // Claims from someone no longer on the list still count.
  for (const c of claims) {
    if (!index.has(c.roommateId)) {
      index.set(c.roommateId, ids.length);
      ids.push(c.roommateId);
    }
  }
  const n = ids.length;
  const U = n; // the "unclaimed" bucket sits after the people
  const lines: PersonLine[][] = ids.map(() => []);
  const itemCents = new Array<number>(n + 1).fill(0);
  const alcoholCents = new Array<number>(n + 1).fill(0);
  const unclaimedItemIds: string[] = [];
  const overclaimedItemIds: string[] = [];

  for (const item of receipt.items) {
    const itemClaims = claims.filter((c) => c.itemId === item.id);
    const weights = new Array<number>(n + 1).fill(0);
    const qty = Math.max(1, item.qty);

    if (itemClaims.length === 0) {
      weights[U] = 1;
      unclaimedItemIds.push(item.id);
    } else {
      const byUnits = itemClaims.filter((c) => c.units !== null);
      const even = itemClaims.filter((c) => c.units === null);
      const claimedUnits = sumCents(byUnits.map((c) => c.units!));
      // Integer weights: scale unit claims by the number of even claimers so the even shares stay whole.
      const k = Math.max(1, even.length);
      if (claimedUnits > qty) {
        overclaimedItemIds.push(item.id);
        for (const c of byUnits) weights[index.get(c.roommateId)!] += c.units!;
      } else {
        for (const c of byUnits) weights[index.get(c.roommateId)!] += c.units! * k;
        const rest = qty - claimedUnits;
        if (even.length > 0) {
          for (const c of even) weights[index.get(c.roommateId)!] += rest;
        } else if (rest > 0) {
          weights[U] += rest * k;
          unclaimedItemIds.push(item.id);
        }
      }
    }

    const parts = allocate(item.lineCents, weights, U);
    parts.forEach((cents, i) => {
      itemCents[i] += cents;
      if (item.category === "alcohol") alcoholCents[i] += cents;
      if (i === U || weights[i] === 0) return;
      const claim = itemClaims.find((c) => index.get(c.roommateId) === i)!;
      lines[i].push({ itemId: item.id, name: item.name, cents, portion: portionLabel(claim, itemClaims, qty) });
    });
  }

  const discountParts = allocate(sumCents(receipt.discounts.map((d) => d.cents)), itemCents, U);
  const net = itemCents.map((c, i) => c - discountParts[i]);
  const taxParts = allocate(sumCents(receipt.taxes.map((t) => t.cents)), net, U);
  const feeParts = allocate(sumCents(receipt.fees.map((f) => f.cents)), net, U);
  // Tip weights: alcohol (after its share of discounts) counts at alcoholTipPct. If that leaves
  // nothing to weigh (an all-drinks bill with no tip on drinks), fall back to plain shares.
  const alcoholFactor = Math.min(100, Math.max(0, options.alcoholTipPct ?? 100)) / 100;
  const tipWeights = net.map((c, i) => {
    const alcoholNet = itemCents[i] > 0 ? (alcoholCents[i] * c) / itemCents[i] : 0;
    return c - (1 - alcoholFactor) * alcoholNet;
  });
  const tipParts = allocate(receipt.tipCents ?? 0, tipWeights.some((w) => w > 0) ? tipWeights : net, U);

  const totalAt = (i: number) => net[i] + taxParts[i] + feeParts[i] + tipParts[i];
  const people: PersonShare[] = ids.map((roommateId, i) => ({
    roommateId,
    lines: lines[i],
    itemsCents: itemCents[i],
    discountCents: discountParts[i],
    taxCents: taxParts[i],
    feesCents: feeParts[i],
    tipCents: tipParts[i],
    totalCents: totalAt(i),
  }));

  return {
    people,
    unclaimedTotalCents: totalAt(U),
    unclaimedItemIds,
    overclaimedItemIds,
    grandTotalCents: sumCents(people.map((p) => p.totalCents)) + totalAt(U),
  };
}

function portionLabel(claim: Claim, itemClaims: Claim[], qty: number): string {
  if (claim.units !== null) return qty > 1 ? `${claim.units} of ${qty}` : "";
  const even = itemClaims.filter((c) => c.units === null).length;
  const unitsTaken = sumCents(itemClaims.map((c) => c.units ?? 0));
  if (unitsTaken > 0) return `share of ${qty - unitsTaken} of ${qty}`;
  return even > 1 ? `1/${even}` : "";
}

// ---------- Settling up ----------

export interface Settlement {
  roommateId: number;
  /** Their own share from splitBill. */
  shareCents: number;
  /** Unclaimed items, which count as the payer's once the bill is closed. */
  unclaimedCents: number;
  /** Positive: their part of covering birthday people. Negative: a birthday person's share others cover. */
  birthdayCents: number;
  /** What this person's part of the bill comes to. For anyone but the payer, what they send the payer. */
  finalCents: number;
}

/**
 * Turn shares into what each person pays: unclaimed items go to the payer (unless includeUnclaimed
 * is false), and each birthday
 * person's share is spread evenly over everyone else who is part of the bill (the payer included).
 * The final amounts always add up to the receipt total.
 */
export function settle(split: Split, payerId: number, birthdayIds: number[], { includeUnclaimed = true } = {}): Settlement[] {
  const rows: Settlement[] = split.people.map((p) => ({ roommateId: p.roommateId, shareCents: p.totalCents, unclaimedCents: 0, birthdayCents: 0, finalCents: 0 }));
  let payer = rows.find((r) => r.roommateId === payerId);
  if (!payer) {
    payer = { roommateId: payerId, shareCents: 0, unclaimedCents: 0, birthdayCents: 0, finalCents: 0 };
    rows.push(payer);
  }
  // While a bill is open, unclaimed items stay their own line instead (includeUnclaimed: false).
  if (includeUnclaimed) payer.unclaimedCents = split.unclaimedTotalCents;

  const birthday = new Set(birthdayIds);
  const before = (r: Settlement) => r.shareCents + r.unclaimedCents;
  const covered = rows.filter((r) => birthday.has(r.roommateId));
  const coverers = rows.filter((r) => !birthday.has(r.roommateId) && (before(r) !== 0 || r.roommateId === payerId));
  if (coverers.length > 0) {
    const gift = sumCents(covered.map(before));
    for (const r of covered) r.birthdayCents = -before(r);
    allocate(gift, coverers.map(() => 1)).forEach((cents, i) => (coverers[i].birthdayCents = cents));
  }
  for (const r of rows) r.finalCents = before(r) + r.birthdayCents;
  return rows;
}

/** A Venmo link that opens a payment to `username` with the amount and note filled in. */
export function venmoPayLink(username: string, cents: number, note: string): string {
  const params = new URLSearchParams({ txn: "pay", amount: (cents / 100).toFixed(2), note });
  return `https://venmo.com/${encodeURIComponent(username)}?${params}`;
}
