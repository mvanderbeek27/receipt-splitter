import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import * as billsRoute from "@/app/api/bills/route";
import * as billRoute from "@/app/api/bills/[id]/route";
import { applyLearnedNames, printedKey, storeKey } from "@/lib/names";
import { fromModel } from "@/lib/receipt";
import type { ItemLine, Receipt } from "@/lib/receipt";
import { addRoommates, ctx, insertBill, item, jsonReq, receipt, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => sql.end());

function scanned(id: string, printed: string, suggested: string, name = suggested): ItemLine {
  return { ...item(id), name, printed, suggested };
}

function costco(items: ItemLine[]): Receipt {
  return { ...receipt(items), merchant: "COSTCO WHOLESALE #482" };
}

async function share(payerId: number, r: Receipt) {
  const form = new FormData();
  form.set("payerId", String(payerId));
  form.set("receipt", JSON.stringify(r));
  return billsRoute.POST(new Request("http://t/api/bills", { method: "POST", body: form }));
}

async function learned() {
  return sql<{ store: string; printed: string; name: string }[]>`select store, printed, name from item_names order by printed`;
}

async function teach(store: string, printed: string, name: string) {
  await sql`insert into item_names (store, printed, name) values (${storeKey(store)}, ${printedKey(printed)}, ${name})`;
}

describe("item name keys", () => {
  it("ignore case, punctuation, spacing and store numbers", () => {
    expect(printedKey("  KS  ORG-BNNA ")).toBe("ks org bnna");
    expect(printedKey("GV 2% MLK")).toBe("gv 2% mlk");
    expect(storeKey("COSTCO WHOLESALE #482")).toBe("costco");
    expect(storeKey("The Home Depot")).toBe("home");
    expect(storeKey("Trader Joe's")).toBe("trader");
  });
});

describe("the model's clear names", () => {
  it("become the item name, keeping the printed text", () => {
    const r = fromModel({
      merchant: "Costco",
      date: null,
      items: [
        { name: "KS ORG BNNA", display_name: "Kirkland organic bananas", quantity: 1, unit_price: null, line_total: 2.49, category: "food", y_top: 0.1, y_bottom: 0.2 },
        { name: "MYSTERY 42", display_name: "  ", quantity: 1, unit_price: null, line_total: 1, category: "other", y_top: 0.2, y_bottom: 0.3 },
      ],
      discounts: [],
      subtotal: null,
      taxes: [],
      fees: [],
      tip: null,
      total: null,
      notes: "",
    });
    expect(r.items[0]).toMatchObject({ name: "Kirkland organic bananas", printed: "KS ORG BNNA", suggested: "Kirkland organic bananas" });
    expect(r.items[1]).toMatchObject({ name: "MYSTERY 42", printed: "MYSTERY 42" });
  });
});

describe("learning names from the payer's edits", () => {
  it("saves a renamed item when a bill is shared, and skips untouched ones", async () => {
    const [ann] = await addRoommates("Ann");
    const res = await share(ann, costco([scanned("a", "KS ORG BNNA", "Organic bananas", "Bananas"), scanned("b", "HNY CRSP APL", "Honeycrisp apples")]));
    expect(res.status).toBe(201);
    expect(await learned()).toEqual([{ store: "costco", printed: "ks org bnna", name: "Bananas" }]);
  });

  it("ignores items typed in by hand and names cleared to blank", async () => {
    const [ann] = await addRoommates("Ann");
    await share(ann, costco([item("a"), scanned("b", "KS ORG BNNA", "Organic bananas", "  ")]));
    expect(await learned()).toEqual([]);
  });

  it("updates a learned name when the payer edits the bill later", async () => {
    const [ann] = await addRoommates("Ann");
    await teach("Costco Wholesale", "KS ORG BNNA", "Bananas");
    const id = await insertBill(ann, "ABCD");
    const res = await billRoute.PUT(jsonReq({ editorId: ann, receipt: costco([scanned("a", "KS ORG BNNA", "Bananas", "Kirkland bananas")]) }, "PUT"), ctx({ id }));
    expect(res.status).toBe(200);
    expect((await learned())[0].name).toBe("Kirkland bananas");
  });

  it("learns nothing when someone other than the payer tries to edit", async () => {
    const [ann, bob] = await addRoommates("Ann", "Bob");
    const id = await insertBill(ann, "ABCD");
    await billRoute.PUT(jsonReq({ editorId: bob, receipt: costco([scanned("a", "KS ORG BNNA", "Bananas", "Nope")]) }, "PUT"), ctx({ id }));
    expect(await learned()).toEqual([]);
  });
});

describe("using learned names on a new scan", () => {
  it("prefers the name learned at the same store", async () => {
    await teach("Costco", "KS ORG BNNA", "Bananas");
    await teach("Kroger", "KS ORG BNNA", "Something else");
    const r = await applyLearnedNames(costco([scanned("a", "ks org  bnna", "Organic bananas"), scanned("b", "HNY CRSP APL", "Honeycrisp apples")]));
    expect(r.items[0]).toMatchObject({ name: "Bananas", suggested: "Bananas", printed: "ks org  bnna" });
    expect(r.items[1].name).toBe("Honeycrisp apples");
  });

  it("uses another store's name only when every store agrees", async () => {
    await teach("Kroger", "ORG BNNA", "Bananas");
    await teach("Aldi", "ORG BNNA", "Bananas");
    await teach("Kroger", "SPCL MIX", "Trail mix");
    await teach("Aldi", "SPCL MIX", "Party mix");
    const r = await applyLearnedNames(costco([scanned("a", "ORG BNNA", "Organic bananas"), scanned("b", "SPCL MIX", "Special mix")]));
    expect(r.items.map((i) => i.name)).toEqual(["Bananas", "Special mix"]);
  });
});

describe("receipts with no store name", () => {
  it("don't share learned names through the empty store key", async () => {
    await teach("", "SPCL MIX", "Trail mix");
    await teach("Aldi", "SPCL MIX", "Party mix");
    const r = await applyLearnedNames({ ...receipt([scanned("a", "SPCL MIX", "Special mix")]), merchant: "" });
    expect(r.items[0].name).toBe("Special mix");
  });

  it("save several renames from one bill at once", async () => {
    const [ann] = await addRoommates("Ann");
    await share(ann, costco([scanned("a", "KS ORG BNNA", "x", "Bananas"), scanned("b", "HNY CRSP APL", "y", "Apples")]));
    expect((await learned()).map((r) => r.name)).toEqual(["Apples", "Bananas"]);
  });
});
