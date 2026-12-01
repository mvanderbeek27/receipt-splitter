import { describe, expect, it } from "vitest";
import { formatCents, parseDollars, dollarsToCents } from "./money";
import type { Receipt } from "./receipt";
import { repairRead, validateReceipt } from "./validate";

function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    merchant: "Test",
    date: "",
    items: [
      { id: "a", name: "Burger", qty: 1, lineCents: 1450, category: "food", yTop: null, yBottom: null },
      { id: "b", name: "Beer", qty: 2, lineCents: 1400, category: "alcohol", yTop: null, yBottom: null },
    ],
    discounts: [],
    subtotalCents: 2850,
    taxes: [{ id: "t", name: "Tax", cents: 253, yTop: null, yBottom: null }],
    fees: [],
    tipCents: null,
    totalCents: 3103,
    notes: "",
    ...over,
  };
}

describe("money helpers", () => {
  it("avoids float noise", () => {
    expect(dollarsToCents(0.1 + 0.2)).toBe(30);
    expect(dollarsToCents(19.99)).toBe(1999);
  });
  it("parses typed amounts", () => {
    expect(parseDollars("$1,234.5")).toBe(123450);
    expect(parseDollars("3")).toBe(300);
    expect(parseDollars("-0.75")).toBe(-75);
    expect(parseDollars("abc")).toBeNull();
    expect(parseDollars("1.234")).toBeNull();
    expect(parseDollars("")).toBeNull();
  });
  it("formats cents", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(-5)).toBe("-$0.05");
  });
});

describe("validateReceipt", () => {
  it("passes a receipt that adds up", () => {
    const v = validateReceipt(receipt());
    expect(v.ok).toBe(true);
    expect(v.checks.every((c) => c.ok)).toBe(true);
  });

  it("flags subtotal and total lines listed as items", () => {
    const r = receipt({
      items: [
        ...receipt().items,
        { id: "x", name: "Subtotal", qty: 1, lineCents: 2850, category: "other", yTop: null, yBottom: null },
      ],
    });
    const v = validateReceipt(r);
    expect(v.ok).toBe(false);
    expect(v.suspectIds).toContain("x");
  });

  it("points at the line whose amount equals the gap", () => {
    const r = receipt({
      items: [
        ...receipt().items,
        { id: "dup", name: "Fries", qty: 1, lineCents: 500, category: "food", yTop: null, yBottom: null },
      ],
    });
    const v = validateReceipt(r);
    expect(v.ok).toBe(false);
    expect(v.suspectIds).toEqual(["dup"]);
    expect(v.messages[0]).toContain("over by $5.00");
  });

  it("subtracts discounts", () => {
    const r = receipt({
      discounts: [{ id: "d", name: "Happy hour", cents: 300, yTop: null, yBottom: null }],
      subtotalCents: 2550,
      taxes: [{ id: "t", name: "Tax", cents: 226, yTop: null, yBottom: null }],
      totalCents: 2776,
    });
    expect(validateReceipt(r).ok).toBe(true);
  });

  it("allows one cent of tax rounding on the total", () => {
    expect(validateReceipt(receipt({ totalCents: 3104 })).ok).toBe(true);
    expect(validateReceipt(receipt({ totalCents: 3105 })).ok).toBe(false);
  });

  it("suggests a handwritten tip when the total is higher and no tip was read", () => {
    const v = validateReceipt(receipt({ totalCents: 3703 }));
    expect(v.ok).toBe(false);
    expect(v.messages[0]).toContain("may be $6.00");
  });

  it("includes multiple taxes, fees and tip", () => {
    const r = receipt({
      taxes: [
        { id: "t1", name: "State", cents: 114, yTop: null, yBottom: null },
        { id: "t2", name: "City", cents: 139, yTop: null, yBottom: null },
      ],
      fees: [{ id: "f", name: "Service 18%", cents: 513, yTop: null, yBottom: null }],
      tipCents: 200,
      totalCents: 2850 + 253 + 513 + 200,
    });
    expect(validateReceipt(r).ok).toBe(true);
  });

  it("works when the receipt prints no subtotal", () => {
    const v = validateReceipt(receipt({ subtotalCents: null }));
    expect(v.ok).toBe(true);
    expect(v.checks).toHaveLength(1);
  });
});

describe("repairRead: Saved notes", () => {
  const saved = [
    { id: "d1", name: "Saved", cents: 150, yTop: null, yBottom: null },
    { id: "d2", name: "Saved", cents: 100, yTop: null, yBottom: null },
  ];

  it("drops 'Saved' notes when the printed prices already add up to the subtotal", () => {
    const r = receipt({ discounts: saved });
    expect(validateReceipt(r).ok).toBe(false);
    const fixed = repairRead(r);
    expect(fixed.discounts).toEqual([]);
    expect(validateReceipt(fixed).ok).toBe(true);
  });

  it("keeps real discounts that the subtotal subtracts", () => {
    const r = receipt({ discounts: saved, subtotalCents: 2600, totalCents: 2853 });
    expect(repairRead(r)).toBe(r);
    expect(validateReceipt(r).ok).toBe(true);
  });

  it("leaves the read alone when there is no subtotal to compare with", () => {
    const r = receipt({ discounts: saved, subtotalCents: null });
    expect(repairRead(r)).toBe(r);
  });
});

describe("repairRead: deposits", () => {
  const deposit = { id: "f1", name: "Bottle deposit", cents: 180, yTop: null, yBottom: null };

  it("turns a deposit the subtotal already counts into an item", () => {
    const r = receipt({ fees: [deposit], subtotalCents: 3030, totalCents: 3283 });
    expect(validateReceipt(r).ok).toBe(false);
    const fixed = repairRead(r);
    expect(fixed.fees).toEqual([]);
    expect(fixed.items.at(-1)).toMatchObject({ id: "f1", name: "Bottle deposit", lineCents: 180, qty: 1, category: "other" });
    expect(validateReceipt(fixed).ok).toBe(true);
  });

  it("keeps fees charged after the subtotal", () => {
    const r = receipt({ fees: [deposit], totalCents: 3283 });
    expect(repairRead(r)).toBe(r);
    expect(validateReceipt(r).ok).toBe(true);
  });
});

describe("repairRead: both", () => {
  it("fixes 'Saved' notes and an in-subtotal deposit together", () => {
    const r = receipt({
      discounts: [{ id: "d1", name: "Saved", cents: 150, yTop: null, yBottom: null }],
      fees: [{ id: "f1", name: "Bottle deposit", cents: 180, yTop: null, yBottom: null }],
      subtotalCents: 3030,
      totalCents: 3283,
    });
    expect(validateReceipt(repairRead(r)).ok).toBe(true);
  });
});
