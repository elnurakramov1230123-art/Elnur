import { q, Queryable, db } from "./db";

export async function audit(actor: string, action: string, target: string | null, details: Record<string, unknown> = {}, c: Queryable = db()) {
  await q(`INSERT INTO audit_log(actor, action, target, details) VALUES ($1,$2,$3,$4)`, [actor, action, target, JSON.stringify(details)], c);
}
