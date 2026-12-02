import "server-only";
import { randomInt } from "node:crypto";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import type { Receipt } from "./receipt";
import type { Claim } from "./split";

// Server-side reads and writes for roommates, bills and claims.

export interface Roommate {
  id: number;
  name: string;
  venmo: string | null;
  color: string;
}

export interface Bill {
  id: string;
  code: string;
  payerId: number;
  status: "open" | "closed";
  receipt: Receipt;
  version: number;
  hasPhoto: boolean;
  createdAt: string;
  closedAt: string | null;
  /** People whose share the others cover. */
  birthdayIds: number[];
  /** How much alcohol counts when splitting the tip: 100 = like food, 50 = half, 0 = no tip on drinks. */
  alcoholTipPct: number;
  claims: Claim[];
}

export interface BillSummary {
  id: string;
  code: string;
  payerId: number;
  status: "open" | "closed";
  merchant: string;
  createdAt: string;
  claimerIds: number[];
}

export class NotFound extends Error {}
export class Conflict extends Error {}
export class Forbidden extends Error {}

const COLORS = ["#2f6fde", "#d9480f", "#2b8a3e", "#ae3ec9", "#e8590c", "#0c8599", "#c2255c", "#5f3dc4"];
// No I, L or O: easy to read aloud and type.
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";

// ---------- Roommates ----------

export async function listRoommates(): Promise<Roommate[]> {
  return sql<Roommate[]>`select id, name, venmo, color from roommates order by id`;
}

export async function addRoommate(name: string, venmo: string | null): Promise<Roommate> {
  const [{ count }] = await sql<{ count: number }[]>`select count(*)::int as count from roommates`;
  try {
    const [row] = await sql<Roommate[]>`
      insert into roommates (name, venmo, color)
      values (${name}, ${venmo}, ${COLORS[count % COLORS.length]})
      returning id, name, venmo, color`;
    return row;
  } catch (error) {
    if (isUniqueViolation(error)) throw new Conflict(`${name} is already on the list.`);
    throw error;
  }
}

export async function updateRoommate(id: number, venmo: string | null): Promise<void> {
  const rows = await sql`update roommates set venmo = ${venmo} where id = ${id} returning id`;
  if (rows.length === 0) throw new NotFound("No such roommate.");
}

// ---------- Bills ----------

export async function createBill(payerId: number, receipt: Receipt, photo: Buffer | null, photoType: string | null): Promise<{ id: string; code: string }> {
  // Retry on the rare clash with another open bill's code.
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
    try {
      const [row] = await sql<{ id: string }[]>`
        insert into bills (code, payer_id, receipt, photo, photo_type)
        values (${code}, ${payerId}, ${sql.json(receipt as never)}, ${photo}, ${photoType})
        returning id`;
      return { id: row.id, code };
    } catch (error) {
      if (isUniqueViolation(error) && (error as { constraint_name?: string }).constraint_name === "bills_open_code") continue;
      if (isForeignKeyViolation(error)) throw new NotFound("No such roommate.");
      throw error;
    }
  }
  throw new Error("Couldn't find a free share code");
}

export async function listBills(): Promise<BillSummary[]> {
  const rows = await sql<{ id: string; code: string; payer_id: number; status: "open" | "closed"; merchant: string; created_at: Date; claimer_ids: number[] }[]>`
    select b.id, b.code, b.payer_id, b.status, b.receipt->>'merchant' as merchant, b.created_at,
           coalesce(array_agg(distinct c.roommate_id) filter (where c.roommate_id is not null), '{}') as claimer_ids
    from bills b left join claims c on c.bill_id = b.id
    where b.status = 'open' or b.created_at > now() - interval '60 days'
    group by b.id
    order by b.status = 'open' desc, b.created_at desc
    limit 50`;
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    payerId: r.payer_id,
    status: r.status,
    merchant: r.merchant ?? "",
    createdAt: r.created_at.toISOString(),
    claimerIds: r.claimer_ids,
  }));
}

export async function getBill(id: string): Promise<Bill> {
  if (!isUuid(id)) throw new NotFound("No such bill.");
  const [b] = await sql<{ id: string; code: string; payer_id: number; status: "open" | "closed"; receipt: Receipt; version: number; has_photo: boolean; created_at: Date; closed_at: Date | null; birthday_ids: number[]; alcohol_tip_pct: number }[]>`
    select id, code, payer_id, status, receipt, version, photo is not null as has_photo, created_at, closed_at, birthday_ids, alcohol_tip_pct
    from bills where id = ${id}`;
  if (!b) throw new NotFound("No such bill.");
  const claims = await sql<Claim[]>`
    select item_id as "itemId", roommate_id as "roommateId", units
    from claims where bill_id = ${id} order by created_at, roommate_id`;
  return {
    id: b.id,
    code: b.code,
    payerId: b.payer_id,
    status: b.status,
    receipt: b.receipt,
    version: b.version,
    hasPhoto: b.has_photo,
    createdAt: b.created_at.toISOString(),
    closedAt: b.closed_at?.toISOString() ?? null,
    birthdayIds: b.birthday_ids,
    alcoholTipPct: b.alcohol_tip_pct,
    claims: [...claims],
  };
}

export async function getBillVersion(id: string): Promise<number> {
  if (!isUuid(id)) throw new NotFound("No such bill.");
  const [row] = await sql<{ version: number }[]>`select version from bills where id = ${id}`;
  if (!row) throw new NotFound("No such bill.");
  return row.version;
}

export async function findOpenBillByCode(code: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`select id from bills where code = ${code.toUpperCase()} and status = 'open'`;
  if (!row) throw new NotFound("No open bill has that code.");
  return row.id;
}

export async function getPhoto(id: string): Promise<{ photo: Buffer; type: string }> {
  if (!isUuid(id)) throw new NotFound("No such bill.");
  const [row] = await sql<{ photo: Buffer | null; photo_type: string | null }[]>`select photo, photo_type from bills where id = ${id}`;
  if (!row?.photo) throw new NotFound("This bill has no photo.");
  return { photo: row.photo, type: row.photo_type ?? "image/jpeg" };
}

/** The payer edits the receipt. Claims on items that no longer exist are dropped. */
export async function updateReceipt(id: string, editorId: number, receipt: Receipt): Promise<void> {
  await payerOnly(id, editorId, async (tx) => {
    const itemIds = receipt.items.map((i) => i.id);
    await tx`update bills set receipt = ${tx.json(receipt as never)} where id = ${id}`;
    await tx`delete from claims where bill_id = ${id} and not (item_id = any(${itemIds}))`;
    // An item whose quantity went down: claims for more than the new quantity become "as many as there are".
    for (const item of receipt.items) {
      await tx`update claims set units = ${item.qty} where bill_id = ${id} and item_id = ${item.id} and units > ${item.qty}`;
    }
  });
}

/** Payer-only bill settings: birthday people and how alcohol counts toward the tip. */
export async function updateSettings(id: string, editorId: number, settings: { birthdayIds?: number[]; alcoholTipPct?: number }): Promise<void> {
  await payerOnly(id, editorId, async (tx) => {
    if (settings.birthdayIds) await tx`update bills set birthday_ids = ${settings.birthdayIds} where id = ${id}`;
    if (settings.alcoholTipPct !== undefined) await tx`update bills set alcohol_tip_pct = ${settings.alcoholTipPct} where id = ${id}`;
  });
}

/** The payer closes the bill (totals are final, claiming stops) or reopens it. */
export async function setStatus(id: string, editorId: number, status: "open" | "closed"): Promise<void> {
  try {
    await payerOnly(
      id,
      editorId,
      async (tx) => {
        await tx`update bills set status = ${status}, closed_at = ${status === "closed" ? new Date() : null} where id = ${id}`;
      },
      { allowClosed: true },
    );
  } catch (error) {
    // Reopening: its share code may have gone to a newer open bill meanwhile.
    if (isUniqueViolation(error)) throw new Conflict("Another open bill is using this one's code now, so it can't be reopened.");
    throw error;
  }
}

export async function deleteBill(id: string, editorId: number): Promise<void> {
  if (!isUuid(id)) throw new NotFound("No such bill.");
  await sql.begin(async (tx) => {
    const [bill] = await tx<{ payer_id: number }[]>`select payer_id from bills where id = ${id} for update`;
    if (!bill) throw new NotFound("No such bill.");
    if (bill.payer_id !== editorId) throw new Forbidden("Only the person who paid can delete this bill.");
    await tx`delete from bills where id = ${id}`;
  });
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- the driver's own default type argument
type Tx = TransactionSql<{}>;

/** Run `fn` in a transaction after checking `editorId` paid the bill (and it's open, unless allowClosed); bumps the version. */
async function payerOnly(id: string, editorId: number, fn: (tx: Tx) => Promise<void>, { allowClosed = false } = {}): Promise<void> {
  if (!isUuid(id)) throw new NotFound("No such bill.");
  await sql.begin(async (tx) => {
    const [bill] = await tx<{ payer_id: number; status: string }[]>`select payer_id, status from bills where id = ${id} for update`;
    if (!bill) throw new NotFound("No such bill.");
    if (bill.payer_id !== editorId) throw new Forbidden("Only the person who paid can change this.");
    if (bill.status !== "open" && !allowClosed) throw new Conflict("This bill is closed. Reopen it to make changes.");
    await fn(tx);
    await tx`update bills set version = version + 1 where id = ${id}`;
  });
}

// ---------- Claims ----------

/**
 * Set one person's claim on one item: units null = even share, n = n of the quantity, 0 = remove.
 * `everyone` replaces the item's claims with an even share for every roommate.
 */
export async function setClaim(
  billId: string,
  change: { itemId: string; byId: number } & ({ roommateId: number; units: number | null } | { everyone: true }),
): Promise<number> {
  if (!isUuid(billId)) throw new NotFound("No such bill.");
  try {
    return await setClaimTx(billId, change);
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new NotFound("No such roommate.");
    throw error;
  }
}

function setClaimTx(billId: string, change: Parameters<typeof setClaim>[1]): Promise<number> {
  return sql.begin(async (tx) => {
    const [bill] = await tx<{ status: string; receipt: Receipt }[]>`select status, receipt from bills where id = ${billId} for update`;
    if (!bill) throw new NotFound("No such bill.");
    if (bill.status !== "open") throw new Conflict("This bill is closed.");
    const item = bill.receipt.items.find((i) => i.id === change.itemId);
    if (!item) throw new NotFound("That item isn't on the receipt any more.");

    if ("everyone" in change) {
      await tx`delete from claims where bill_id = ${billId} and item_id = ${change.itemId}`;
      await tx`
        insert into claims (bill_id, item_id, roommate_id, units, created_by)
        select ${billId}, ${change.itemId}, id, null, ${change.byId} from roommates`;
    } else if (change.units === 0) {
      await tx`delete from claims where bill_id = ${billId} and item_id = ${change.itemId} and roommate_id = ${change.roommateId}`;
    } else {
      if (change.units !== null && change.units > item.qty) throw new Conflict(`There are only ${item.qty}.`);
      await tx`
        insert into claims (bill_id, item_id, roommate_id, units, created_by)
        values (${billId}, ${change.itemId}, ${change.roommateId}, ${change.units}, ${change.byId})
        on conflict (bill_id, item_id, roommate_id) do update set units = excluded.units, created_by = excluded.created_by`;
    }
    const [row] = await tx<{ version: number }[]>`update bills set version = version + 1 where id = ${billId} returning version`;
    return row.version;
  });
}

// ---------- helpers ----------

function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

function isForeignKeyViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23503";
}
