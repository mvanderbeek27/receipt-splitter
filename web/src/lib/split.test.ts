import { describe, expect, it } from "vitest";
import type { ItemLine, Receipt } from "./receipt";
import { allocate, splitBill, type Claim } from "./split";

const item = (id: string, lineCents: number, qty = 1): ItemLine => ({
  id,
  name: id,
  qty,
  lineCents,
  category: "food",
  yTop: null,
  yBottom: null,
});

function bill(items: ItemLine[], extra: Partial<Receipt> = {}): Receipt {
  return {
    merchant: "",
    date: "",
    items,
    discounts: [],
    subtotalCents: null,
    taxes: [],
    fees: [],
    tipCents: null,
    totalCents: null,
    notes: "",
    ...extra,
  };
}

const total = (r: Receipt) =>
  r.items.reduce((a, i) => a + i.lineCents, 0) -
  r.discounts.reduce((a, d) => a + d.cents, 0) +
  r.taxes.reduce((a, t) => a + t.cents, 0) +
  r.fees.reduce((a, f) => a + f.cents, 0) +
  (r.tipCents ?? 0);

describe("allocate", () => {
  it("always sums exactly", () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(allocate(1, [1, 1, 1])).toEqual([1, 0, 0]);
    expect(allocate(999, [2, 1])).toEqual([666, 333]);
    expect(allocate(-100, [1, 2])).toEqual([-33, -67]);
  });
  it("gives everything to the fallback when all weights are zero", () => {
    expect(allocate(500, [0, 0, 0])).toEqual([0, 0, 500]);
  });
  it("ignores negative weights", () => {
    expect(allocate(100, [-5, 1])).toEqual([0, 100]);
  });
});

describe("splitBill", () => {
  it("splits a shared item evenly and puts the odd cent first", () => {
    const r = bill([item("pizza", 1000)]);
    const claims: Claim[] = [1, 2, 3].map((id) => ({ itemId: "pizza", roommateId: id, units: null }));
    const s = splitBill(r, claims, [1, 2, 3]);
    expect(s.people.map((p) => p.totalCents)).toEqual([334, 333, 333]);
    expect(s.people[0].lines[0].portion).toBe("1/3");
    expect(s.unclaimedTotalCents).toBe(0);
  });

  it("handles partial units: 4 of 12 wings", () => {
    const r = bill([item("wings", 1600, 12)]);
    const s = splitBill(r, [{ itemId: "wings", roommateId: 1, units: 4 }], [1, 2]);
    expect(s.people[0].itemsCents).toBe(533);
    expect(s.people[0].lines[0].portion).toBe("4 of 12");
    expect(s.unclaimedItemIds).toEqual(["wings"]);
    expect(s.unclaimedTotalCents).toBe(1067);
  });

  it("lets even claimers share what unit claimers left", () => {
    const r = bill([item("wings", 1200, 12)]);
    const s = splitBill(
      r,
      [
        { itemId: "wings", roommateId: 1, units: 6 },
        { itemId: "wings", roommateId: 2, units: null },
        { itemId: "wings", roommateId: 3, units: null },
      ],
      [1, 2, 3],
    );
    expect(s.people.map((p) => p.itemsCents)).toEqual([600, 300, 300]);
    expect(s.unclaimedTotalCents).toBe(0);
  });

  it("flags over-claimed items but still charges the full price", () => {
    const r = bill([item("beer", 1500, 3)]);
    const s = splitBill(
      r,
      [
        { itemId: "beer", roommateId: 1, units: 2 },
        { itemId: "beer", roommateId: 2, units: 2 },
      ],
      [1, 2],
    );
    expect(s.overclaimedItemIds).toEqual(["beer"]);
    expect(s.people.map((p) => p.itemsCents)).toEqual([750, 750]);
  });

  it("spreads discounts, tax, fees and tip in proportion and matches the receipt to the cent", () => {
    const r = bill([item("a", 1999), item("b", 1450), item("c", 733)], {
      discounts: [{ id: "d", name: "promo", cents: 300, yTop: null, yBottom: null }],
      taxes: [
        { id: "t1", name: "state", cents: 171, yTop: null, yBottom: null },
        { id: "t2", name: "city", cents: 166, yTop: null, yBottom: null },
      ],
      fees: [{ id: "f", name: "service", cents: 699, yTop: null, yBottom: null }],
      tipCents: 777,
    });
    const claims: Claim[] = [
      { itemId: "a", roommateId: 1, units: null },
      { itemId: "b", roommateId: 2, units: null },
      { itemId: "c", roommateId: 1, units: null },
      { itemId: "c", roommateId: 3, units: null },
    ];
    const s = splitBill(r, claims, [1, 2, 3]);
    expect(s.unclaimedTotalCents).toBe(0);
    expect(s.grandTotalCents).toBe(total(r));
    expect(s.people.reduce((a, p) => a + p.totalCents, 0)).toBe(total(r));
    // Person 1 ate the most, so pays the most tax.
    expect(s.people[0].taxCents).toBeGreaterThan(s.people[1].taxCents);
  });

  it("keeps everything unclaimed when nobody has claimed yet", () => {
    const r = bill([item("a", 1000)], { taxes: [{ id: "t", name: "tax", cents: 89, yTop: null, yBottom: null }], tipCents: 200 });
    const s = splitBill(r, [], [1, 2]);
    expect(s.people.every((p) => p.totalCents === 0)).toBe(true);
    expect(s.unclaimedTotalCents).toBe(1289);
  });

  it("counts claims from someone not in the roommate list", () => {
    const s = splitBill(bill([item("a", 500)]), [{ itemId: "a", roommateId: 9, units: null }], [1]);
    expect(s.people.find((p) => p.roommateId === 9)?.totalCents).toBe(500);
  });

  it("ignores claims on items that were deleted from the receipt", () => {
    const s = splitBill(bill([item("a", 500)]), [{ itemId: "gone", roommateId: 1, units: null }], [1]);
    expect(s.people[0].totalCents).toBe(0);
    expect(s.unclaimedTotalCents).toBe(500);
  });
});
