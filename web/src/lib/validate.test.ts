import { describe, expect, it } from "vitest";
import { formatCents, parseDollars, dollarsToCents } from "./money";
import type { Receipt } from "./receipt";
import { validateReceipt } from "./validate";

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
