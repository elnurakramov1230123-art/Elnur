import { Pool, PoolClient, QueryResultRow } from "pg";
import { config } from "./config";

let pool: Pool | null = null;
export function db(): Pool {
  if (!pool) pool = new Pool({ connectionString: config().DATABASE_URL, max: 10 });
  return pool;
}
export async function closeDb() {
  if (pool) await pool.end();
  pool = null;
}

export type Queryable = Pick<PoolClient, "query">;

export async function q<T extends QueryResultRow = any>(sql: string, params: unknown[] = [], c: Queryable = db()): Promise<T[]> {
  const r = await c.query<T>(sql, params as any[]);
  return r.rows;
}
export async function one<T extends QueryResultRow = any>(sql: string, params: unknown[] = [], c: Queryable = db()): Promise<T | null> {
  const rows = await q<T>(sql, params, c);
  return rows[0] ?? null;
}

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
