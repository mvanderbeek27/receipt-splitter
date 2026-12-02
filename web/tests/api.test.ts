import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import * as roommatesRoute from "@/app/api/roommates/route";
import * as billsRoute from "@/app/api/bills/route";
import * as billRoute from "@/app/api/bills/[id]/route";
import * as claimsRoute from "@/app/api/bills/[id]/claims/route";
import * as settingsRoute from "@/app/api/bills/[id]/settings/route";
import * as statusRoute from "@/app/api/bills/[id]/status/route";
import * as photoRoute from "@/app/api/bills/[id]/photo/route";
import * as joinRoute from "@/app/api/join/[code]/route";
import { addRoommates, ctx, insertBill, item, jsonReq, receipt, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(() => sql.end());

const getBill = async (id: string) => (await (await billRoute.GET(new Request("http://t/x"), ctx({ id }))).json()).bill;

function claim(id: string, body: unknown) {
  return claimsRoute.POST(jsonReq(body), ctx({ id }));
}

describe("roommates", () => {
  it("adds a roommate and strips the @ from Venmo", async () => {
    const res = await roommatesRoute.POST(jsonReq({ name: "Ann", venmo: "@ann_1" }));
    expect(res.status).toBe(201);
    expect((await res.json()).roommate).toMatchObject({ name: "Ann", venmo: "ann_1" });
    expect((await (await roommatesRoute.GET()).json()).roommates).toHaveLength(1);
  });

  it("rejects a duplicate name with 409", async () => {
    await roommatesRoute.POST(jsonReq({ name: "Ann" }));
    expect((await roommatesRoute.POST(jsonReq({ name: "Ann" }))).status).toBe(409);
  });

  it("rejects a bad Venmo handle with 400", async () => {
    expect((await roommatesRoute.POST(jsonReq({ name: "Bob", venmo: "no spaces!" }))).status).toBe(400);
  });

  it("rejects a missing name and a non-JSON body", async () => {
    expect((await roommatesRoute.POST(jsonReq({}))).status).toBe(400);
    expect((await roommatesRoute.POST(new Request("http://t/x", { method: "POST", body: "nope" }))).status).toBe(400);
  });

  it("PATCH changes Venmo; unknown id is 404", async () => {
    const [ann] = await addRoommates("Ann");
    expect((await roommatesRoute.PATCH(jsonReq({ id: ann, venmo: "ann2" }, "PATCH"))).status).toBe(200);
    expect((await roommatesRoute.PATCH(jsonReq({ id: 9999, venmo: "x" }, "PATCH"))).status).toBe(404);
  });
});

describe("create bill", () => {
  function form(fields: Record<string, string | Blob>) {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return new Request("http://t/api/bills", { method: "POST", body: f });
  }

  it("creates a bill from multipart with a photo", async () => {
    const [ann] = await addRoommates("Ann");
    const res = await billsRoute.POST(
      form({ payerId: String(ann), receipt: JSON.stringify(receipt()), photo: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }) }),
    );
    expect(res.status).toBe(201);
    const { id, code } = await res.json();
    expect(code).toMatch(/^[A-Z]{4}$/);
    expect((await getBill(id)).hasPhoto).toBe(true);
    expect((await (await billsRoute.GET()).json()).bills).toHaveLength(1);
  });

  it("400 for bad receipt JSON, no items, bad payer", async () => {
    const [ann] = await addRoommates("Ann");
    expect((await billsRoute.POST(form({ payerId: String(ann), receipt: "{not json" }))).status).toBe(400);
    expect((await billsRoute.POST(form({ payerId: String(ann), receipt: JSON.stringify(receipt([])) }))).status).toBe(400);
    expect((await billsRoute.POST(form({ payerId: "0", receipt: JSON.stringify(receipt()) }))).status).toBe(400);
  });

  it("404 for a payer that does not exist, 415 for a non-image photo", async () => {
    const [ann] = await addRoommates("Ann");
    expect((await billsRoute.POST(form({ payerId: "999", receipt: JSON.stringify(receipt()) }))).status).toBe(404);
    const bad = form({ payerId: String(ann), receipt: JSON.stringify(receipt()), photo: new Blob(["<html>"], { type: "text/html" }) });
    expect((await billsRoute.POST(bad)).status).toBe(415);
  });
});

describe("join by code", () => {
  it("finds an open bill case-insensitively", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "ABCD");
    for (const code of ["ABCD", "abcd", "AbCd"]) {
      const res = await joinRoute.GET(new Request("http://t/x"), ctx({ code }));
      expect(await res.json()).toEqual({ id });
    }
  });

  it("404 for an unknown or closed code, 400 for a malformed one", async () => {
    const [ann] = await addRoommates("Ann");
    await insertBill(ann, "DONE", "closed");
    expect((await joinRoute.GET(new Request("http://t/x"), ctx({ code: "ZZZZ" }))).status).toBe(404);
    expect((await joinRoute.GET(new Request("http://t/x"), ctx({ code: "DONE" }))).status).toBe(404);
    expect((await joinRoute.GET(new Request("http://t/x"), ctx({ code: "AB1" }))).status).toBe(400);
  });
});

describe("claims", () => {
  async function setup() {
    const [ann, bob, cy] = await addRoommates("Ann", "Bob", "Cy");
    const id = await insertBill(ann, "WXYZ");
    return { ann, bob, cy, id };
  }

  it("even share (units null) and unit claims", async () => {
    const { ann, bob, id } = await setup();
    expect((await claim(id, { itemId: "a", byId: ann, roommateId: ann, units: null })).status).toBe(200);
    expect((await claim(id, { itemId: "b", byId: ann, roommateId: bob, units: 3 })).status).toBe(200);
    const bill = await getBill(id);
    expect(bill.claims).toEqual(
      expect.arrayContaining([
        { itemId: "a", roommateId: ann, units: null },
        { itemId: "b", roommateId: bob, units: 3 },
      ]),
    );
    expect(bill.version).toBe(3);
  });

  it("units above qty is 409; units 0 removes", async () => {
    const { ann, id } = await setup();
    expect((await claim(id, { itemId: "b", byId: ann, roommateId: ann, units: 5 })).status).toBe(409);
    await claim(id, { itemId: "b", byId: ann, roommateId: ann, units: 2 });
    await claim(id, { itemId: "b", byId: ann, roommateId: ann, units: 0 });
    expect((await getBill(id)).claims).toEqual([]);
  });

  it("negative or fractional units is 400", async () => {
    const { ann, id } = await setup();
    expect((await claim(id, { itemId: "a", byId: ann, roommateId: ann, units: -1 })).status).toBe(400);
    expect((await claim(id, { itemId: "a", byId: ann, roommateId: ann, units: 1.5 })).status).toBe(400);
  });

  it("everyone claims for every roommate, replacing earlier claims", async () => {
    const { ann, bob, cy, id } = await setup();
    await claim(id, { itemId: "b", byId: ann, roommateId: bob, units: 2 });
    expect((await claim(id, { itemId: "b", byId: ann, everyone: true })).status).toBe(200);
    const claims = (await getBill(id)).claims;
    expect(claims.map((c: { roommateId: number }) => c.roommateId).sort()).toEqual([ann, bob, cy].sort());
    expect(claims.every((c: { units: number | null }) => c.units === null)).toBe(true);
  });

  it("unknown roommate, item or bill is 404", async () => {
    const { ann, id } = await setup();
    expect((await claim(id, { itemId: "a", byId: ann, roommateId: 9999, units: null })).status).toBe(404);
    expect((await claim(id, { itemId: "nope", byId: ann, roommateId: ann, units: null })).status).toBe(404);
    expect((await claim("not-a-uuid", { itemId: "a", byId: ann, roommateId: ann, units: null })).status).toBe(404);
    expect((await claim("00000000-0000-0000-0000-000000000000", { itemId: "a", byId: ann, roommateId: ann, units: null })).status).toBe(404);
  });

  it("unknown claimer in 'by' is 404 too", async () => {
    const { ann, id } = await setup();
    expect((await claim(id, { itemId: "a", byId: 9999, roommateId: ann, units: null })).status).toBe(404);
  });

  it("a closed bill refuses claims with 409", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "SHUT", "closed");
    expect((await claim(id, { itemId: "a", byId: ann, roommateId: ann, units: null })).status).toBe(409);
    expect((await claim(id, { itemId: "a", byId: ann, everyone: true })).status).toBe(409);
  });
});

describe("polling", () => {
  it("returns unchanged when ?v matches, the bill otherwise", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "POLL");
    const same = await billRoute.GET(new Request("http://t/x?v=1"), ctx({ id }));
    expect(await same.json()).toEqual({ unchanged: true, version: 1 });
    const stale = await (await billRoute.GET(new Request("http://t/x?v=0"), ctx({ id }))).json();
    expect(stale.bill.id).toBe(id);
    const old = await (await billRoute.GET(new Request("http://t/x?v=7"), ctx({ id }))).json();
    expect(old.bill.version).toBe(1);
  });

  it("404 for an unknown bill", async () => {
    expect((await billRoute.GET(new Request("http://t/x"), ctx({ id: "00000000-0000-0000-0000-000000000000" }))).status).toBe(404);
  });
});

describe("payer-only changes", () => {
  async function setup() {
    const [ann, bob] = await addRoommates("Ann", "Bob");
    const id = await insertBill(ann, "PAYR");
    return { ann, bob, id };
  }

  it("403 from a non-payer on PUT receipt, settings and status", async () => {
    const { bob, id } = await setup();
    const put = await billRoute.PUT(jsonReq({ editorId: bob, receipt: receipt() }, "PUT"), ctx({ id }));
    const patch = await settingsRoute.PATCH(jsonReq({ editorId: bob, alcoholTipPct: 50 }, "PATCH"), ctx({ id }));
    const status = await statusRoute.POST(jsonReq({ editorId: bob, status: "closed" }), ctx({ id }));
    expect([put.status, patch.status, status.status]).toEqual([403, 403, 403]);
    expect((await getBill(id)).version).toBe(1);
  });

  it("settings: payer can set them; closed bill 409; empty body 400; bad values 400", async () => {
    const { ann, bob, id } = await setup();
    const ok = await settingsRoute.PATCH(jsonReq({ editorId: ann, alcoholTipPct: 50, birthdayIds: [bob, bob] }, "PATCH"), ctx({ id }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).bill).toMatchObject({ alcoholTipPct: 50, birthdayIds: [bob] });
    expect((await settingsRoute.PATCH(jsonReq({ editorId: ann }, "PATCH"), ctx({ id }))).status).toBe(400);
    expect((await settingsRoute.PATCH(jsonReq({ editorId: ann, alcoholTipPct: 33 }, "PATCH"), ctx({ id }))).status).toBe(400);
    await statusRoute.POST(jsonReq({ editorId: ann, status: "closed" }), ctx({ id }));
    expect((await settingsRoute.PATCH(jsonReq({ editorId: ann, alcoholTipPct: 0 }, "PATCH"), ctx({ id }))).status).toBe(409);
  });

  it("an unknown birthday id does not 500", async () => {
    const { ann, id } = await setup();
    const res = await settingsRoute.PATCH(jsonReq({ editorId: ann, birthdayIds: [9999] }, "PATCH"), ctx({ id }));
    expect(res.status).toBeLessThan(500);
  });

  it("PUT receipt on a closed bill is 409", async () => {
    const { ann, id } = await setup();
    await statusRoute.POST(jsonReq({ editorId: ann, status: "closed" }), ctx({ id }));
    expect((await billRoute.PUT(jsonReq({ editorId: ann, receipt: receipt() }, "PUT"), ctx({ id }))).status).toBe(409);
  });
});

describe("PUT receipt and claims", () => {
  it("removing an item drops its claims", async () => {
    const [ann, bob] = await addRoommates("Ann", "Bob");
    const id = await insertBill(ann, "EDIT");
    await claim(id, { itemId: "a", byId: ann, roommateId: ann, units: null });
    await claim(id, { itemId: "b", byId: ann, roommateId: bob, units: 2 });
    const res = await billRoute.PUT(jsonReq({ editorId: ann, receipt: receipt([item("b", 4, 2000)]) }, "PUT"), ctx({ id }));
    expect(res.status).toBe(200);
    expect((await res.json()).bill.claims).toEqual([{ itemId: "b", roommateId: bob, units: 2 }]);
  });

  it("lowering qty clamps unit claims; even shares stay null", async () => {
    const [ann, bob] = await addRoommates("Ann", "Bob");
    const id = await insertBill(ann, "CLMP");
    await claim(id, { itemId: "b", byId: ann, roommateId: ann, units: 4 });
    await claim(id, { itemId: "b", byId: ann, roommateId: bob, units: null });
    const res = await billRoute.PUT(jsonReq({ editorId: ann, receipt: receipt([item("a"), item("b", 2, 2000)]) }, "PUT"), ctx({ id }));
    const claims = (await res.json()).bill.claims;
    expect(claims).toEqual(
      expect.arrayContaining([
        { itemId: "b", roommateId: ann, units: 2 },
        { itemId: "b", roommateId: bob, units: null },
      ]),
    );
  });

  it("an empty item list is 400", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "EMPT");
    expect((await billRoute.PUT(jsonReq({ editorId: ann, receipt: receipt([]) }, "PUT"), ctx({ id }))).status).toBe(400);
  });
});

describe("close and reopen", () => {
  it("closes and reopens", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "OPEN");
    const closed = await (await statusRoute.POST(jsonReq({ editorId: ann, status: "closed" }), ctx({ id }))).json();
    expect(closed.bill.status).toBe("closed");
    expect(closed.bill.closedAt).not.toBeNull();
    const reopened = await (await statusRoute.POST(jsonReq({ editorId: ann, status: "open" }), ctx({ id }))).json();
    expect(reopened.bill).toMatchObject({ status: "open", closedAt: null });
  });

  it("reopening is 409 when another open bill took the code", async () => {
    const [ann] = await addRoommates("Ann");
    const old = await insertBill(ann, "SAME", "closed");
    await insertBill(ann, "SAME", "open");
    const res = await statusRoute.POST(jsonReq({ editorId: ann, status: "open" }), ctx({ id: old }));
    expect(res.status).toBe(409);
    expect((await getBill(old)).status).toBe("closed");
  });

  it("bad status is 400", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "BADS");
    expect((await statusRoute.POST(jsonReq({ editorId: ann, status: "paid" }), ctx({ id }))).status).toBe(400);
  });
});

describe("photo", () => {
  it("serves the photo with the stored type and nosniff", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "PICS");
    await sql`update bills set photo = ${Buffer.from([0xff, 0xd8, 0xff])}, photo_type = 'image/jpeg' where id = ${id}`;
    const res = await photoRoute.GET(new Request("http://t/x"), ctx({ id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
  });

  it("falls back to octet-stream for an odd stored type; 404 with no photo", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "ODDT");
    expect((await photoRoute.GET(new Request("http://t/x"), ctx({ id }))).status).toBe(404);
    await sql`update bills set photo = ${Buffer.from("<script>")}, photo_type = 'text/html' where id = ${id}`;
    const res = await photoRoute.GET(new Request("http://t/x"), ctx({ id }));
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("deleting a bill", () => {
  const del = (id: string, editorId: number) => billRoute.DELETE(jsonReq({ editorId }, "DELETE"), ctx({ id }));

  it("lets the payer delete it, claims and all", async () => {
    const [ann, bob] = await addRoommates("Ann", "Bob");
    const id = await insertBill(ann, "ABCD");
    expect((await claim(id, { itemId: "a", byId: bob, roommateId: bob, units: null })).status).toBe(200);
    expect((await del(id, ann)).status).toBe(204);
    expect((await billRoute.GET(new Request("http://t/x"), ctx({ id }))).status).toBe(404);
    expect((await sql`select 1 from claims where bill_id = ${id}`).length).toBe(0);
  });

  it("leaves other bills and their claims alone", async () => {
    const [ann, bob] = await addRoommates("Ann", "Bob");
    const id = await insertBill(ann, "ABCD");
    const other = await insertBill(ann, "WXYZ");
    expect((await claim(other, { itemId: "a", byId: bob, roommateId: bob, units: null })).status).toBe(200);
    await del(id, ann);
    expect((await getBill(other)).claims).toHaveLength(1);
  });

  it("deletes a closed bill too", async () => {
    const [ann] = await addRoommates("Ann");
    const id = await insertBill(ann, "ABCD", "closed");
    expect((await del(id, ann)).status).toBe(204);
  });

  it("refuses anyone but the payer", async () => {
    const [ann, bob] = await addRoommates("Ann", "Bob");
    const id = await insertBill(ann, "ABCD");
    expect((await del(id, bob)).status).toBe(403);
    expect((await getBill(id)).id).toBe(id);
  });

  it("404s for a missing bill and 400s without an editor", async () => {
    const [ann] = await addRoommates("Ann");
    expect((await del("00000000-0000-4000-8000-000000000000", ann)).status).toBe(404);
    const id = await insertBill(ann, "ABCD");
    expect((await billRoute.DELETE(jsonReq({}, "DELETE"), ctx({ id }))).status).toBe(400);
  });
});
