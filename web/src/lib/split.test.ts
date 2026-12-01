import { describe, expect, it } from "vitest";
import type { ItemLine, Receipt } from "./receipt";
import { allocate, settle, splitBill, venmoPayLink, type Claim } from "./split";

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

describe("alcohol tip rate", () => {
  const r = bill([{ ...item("food", 2000), category: "food" }, { ...item("beer", 2000), category: "alcohol" }], { tipCents: 800 });
  const claims: Claim[] = [
    { itemId: "food", roommateId: 1, units: null },
    { itemId: "beer", roommateId: 2, units: null },
  ];
  it("splits the tip evenly by default", () => {
    expect(splitBill(r, claims, [1, 2]).people.map((p) => p.tipCents)).toEqual([400, 400]);
  });
  it("puts no tip on drinks at 0%", () => {
    expect(splitBill(r, claims, [1, 2], { alcoholTipPct: 0 }).people.map((p) => p.tipCents)).toEqual([800, 0]);
  });
  it("counts drinks at half at 50%", () => {
    const s = splitBill(r, claims, [1, 2], { alcoholTipPct: 50 });
    expect(s.people.map((p) => p.tipCents)).toEqual([533, 267]);
    expect(s.grandTotalCents).toBe(4800);
  });
  it("falls back to plain shares when the bill is all drinks", () => {
    const drinks = bill([{ ...item("beer", 1000), category: "alcohol" }], { tipCents: 200 });
    const s = splitBill(drinks, [{ itemId: "beer", roommateId: 1, units: null }], [1], { alcoholTipPct: 0 });
    expect(s.people[0].tipCents).toBe(200);
    expect(s.unclaimedTotalCents).toBe(0);
  });
});

describe("settle", () => {
  const r = bill([item("a", 3000), item("b", 2000), item("c", 1000), item("left", 500)]);
  const claims: Claim[] = [
    { itemId: "a", roommateId: 1, units: null },
    { itemId: "b", roommateId: 2, units: null },
    { itemId: "c", roommateId: 3, units: null },
  ];
  const s = splitBill(r, claims, [1, 2, 3]);

  it("gives unclaimed items to the payer", () => {
    const out = settle(s, 1, []);
    expect(out.map((p) => p.finalCents)).toEqual([3500, 2000, 1000]);
  });

  it("spreads a birthday person's share over everyone else, payer included", () => {
    const out = settle(s, 1, [3]);
    expect(out.map((p) => p.finalCents)).toEqual([4000, 2500, 0]);
    expect(out.reduce((a, p) => a + p.finalCents, 0)).toBe(6500);
  });

  it("handles the payer's birthday", () => {
    const out = settle(s, 1, [1]);
    expect(out.map((p) => p.finalCents)).toEqual([0, 3750, 2750]);
  });

  it("leaves things alone when everyone has a birthday", () => {
    const out = settle(s, 1, [1, 2, 3]);
    expect(out.map((p) => p.finalCents)).toEqual([3500, 2000, 1000]);
  });

  it("adds the payer when they had nothing", () => {
    const out = settle(splitBill(r, claims.slice(1), [2, 3]), 9, []);
    expect(out.find((p) => p.roommateId === 9)?.finalCents).toBe(3500);
  });
});

describe("venmoPayLink", () => {
  it("fills in the amount and note", () => {
    expect(venmoPayLink("max-v", 1234, "Lupe's Pizzeria")).toBe("https://venmo.com/max-v?txn=pay&amount=12.34&note=Lupe%27s+Pizzeria");
  });
});
