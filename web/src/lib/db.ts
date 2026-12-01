import "server-only";
import postgres from "postgres";

// One client per server instance. In dev, keep it on globalThis so hot reloads don't open new pools.
const globalForDb = globalThis as unknown as { sql?: postgres.Sql };

function connect(): postgres.Sql {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return postgres(url, {
    max: 3,
    // Neon's pooled connection (PgBouncer) doesn't keep prepared statements between requests.
    prepare: false,
  });
}

export const sql: postgres.Sql = globalForDb.sql ?? connect();
if (process.env.NODE_ENV !== "production") globalForDb.sql = sql;
