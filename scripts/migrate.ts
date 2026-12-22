import fs from "node:fs";
import path from "node:path";
import { db, closeDb } from "../src/lib/db";

export async function migrate(dir = path.resolve("db/migrations")) {
  const pool = db();
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const done = new Set((await pool.query(`SELECT name FROM schema_migrations`)).rows.map((r) => r.name));
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), "utf8");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(sql);
      await c.query(`INSERT INTO schema_migrations(name) VALUES ($1)`, [f]);
      await c.query("COMMIT");
      console.log("applied", f);
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  migrate().then(() => closeDb()).catch((e) => { console.error(e); process.exit(1); });
}
