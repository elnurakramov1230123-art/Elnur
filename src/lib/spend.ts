import { PoolClient } from "pg";
import { config } from "./config";
import { tx, one, q, db } from "./db";
import { audit } from "./audit";
import { isKilled } from "./settings";

// Server-side spend control. Every paid external call (ads, image generation,
// Claude) must first reserve() money here. Defaults are zero, so nothing can be
// spent until the owner approves limits in the admin panel (behind 2FA).
// No AI agent has a tool that reaches setLimits().

export type SpendCategory = "ads" | "generation" | "llm";

export class SpendBlocked extends Error {
  constructor(public category: SpendCategory, public reason: string) {
    super(`spend blocked (${category}): ${reason}`);
  }
}

type Limits = { daily_cents: string; monthly_cents: string; total_cents: string; approved_at: Date | null };

async function usage(c: PoolClient, category: SpendCategory) {
  const r = await one<{ day: string; month: string; total: string }>(
    `SELECT
       COALESCE(SUM(amount_cents) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'),0) AS day,
       COALESCE(SUM(amount_cents) FILTER (WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'),0) AS month,
       COALESCE(SUM(amount_cents),0) AS total
     FROM spend_ledger WHERE category=$1 AND status IN ('reserved','committed')`,
    [category],
    c,
  );
  return { day: Number(r!.day), month: Number(r!.month), total: Number(r!.total) };
}

/** Atomically reserve spend. Throws SpendBlocked if any limit would be exceeded.
 *  Idempotent per idempotencyKey (a retried job never double-reserves). */
export async function reserve(category: SpendCategory, amountCents: number, ref: string, idempotencyKey?: string, meta: object = {}) {
  if (!Number.isInteger(amountCents) || amountCents < 0) throw new Error("amount must be a non-negative integer");
  return tx(async (c) => {
    if (idempotencyKey) {
      const existing = await one<{ id: string; status: string }>(`SELECT id, status FROM spend_ledger WHERE idempotency_key=$1`, [idempotencyKey], c);
      if (existing) return existing.id;
    }
    // Serialise reservations per category.
    const lim = await one<Limits>(`SELECT daily_cents, monthly_cents, total_cents, approved_at FROM spend_limits WHERE category=$1 FOR UPDATE`, [category], c);
    if (!lim) throw new SpendBlocked(category, "no limits row");
    if (await isKilled(c)) throw new SpendBlocked(category, "kill switch is on");
    if (!lim.approved_at) throw new SpendBlocked(category, "budget not approved by owner");
    const u = await usage(c, category);
    const hard = Math.round(config().HARD_SPEND_CAP_USD * 100);
    if (u.day + amountCents > Number(lim.daily_cents)) throw new SpendBlocked(category, "daily limit");
    if (u.month + amountCents > Number(lim.monthly_cents)) throw new SpendBlocked(category, "monthly limit");
    if (u.total + amountCents > Number(lim.total_cents)) throw new SpendBlocked(category, "total limit");
    if (u.total + amountCents > hard) throw new SpendBlocked(category, "server hard cap");
    const row = await one<{ id: string }>(
      `INSERT INTO spend_ledger(category, amount_cents, status, ref, idempotency_key, meta) VALUES ($1,$2,'reserved',$3,$4,$5) RETURNING id`,
      [category, amountCents, ref, idempotencyKey ?? null, JSON.stringify(meta)],
      c,
    );
    return row!.id;
  });
}

/** Convert a reservation to actual cost. Actual may be lower than reserved; if
 *  higher, the extra is recorded too (real money already left) and flagged. */
export async function commit(ledgerId: string, actualCents?: number) {
  const r = await one<{ amount_cents: string; category: string }>(
    `UPDATE spend_ledger SET status='committed', amount_cents=COALESCE($2, amount_cents), updated_at=now()
     WHERE id=$1 AND status='reserved' RETURNING amount_cents, category`,
    [ledgerId, actualCents ?? null],
  );
  return r;
}
export async function release(ledgerId: string) {
  await q(`UPDATE spend_ledger SET status='released', updated_at=now() WHERE id=$1 AND status='reserved'`, [ledgerId]);
}

/** Record spend that happened outside our reservation flow (e.g. Meta insights). */
export async function recordActual(category: SpendCategory, amountCents: number, ref: string, idempotencyKey: string) {
  await q(
    `INSERT INTO spend_ledger(category, amount_cents, status, ref, idempotency_key) VALUES ($1,$2,'committed',$3,$4)
     ON CONFLICT (idempotency_key) DO UPDATE SET amount_cents=EXCLUDED.amount_cents, updated_at=now()`,
    [category, amountCents, ref, idempotencyKey],
  );
}

export async function remaining(category: SpendCategory) {
  return tx(async (c) => {
    const lim = await one<Limits>(`SELECT daily_cents, monthly_cents, total_cents, approved_at FROM spend_limits WHERE category=$1`, [category], c);
    const u = await usage(c, category);
    const hard = Math.round(config().HARD_SPEND_CAP_USD * 100);
    if (!lim || !lim.approved_at) return { day: 0, month: 0, total: 0, used: u, approved: false };
    return {
      day: Math.max(0, Number(lim.daily_cents) - u.day),
      month: Math.max(0, Number(lim.monthly_cents) - u.month),
      total: Math.max(0, Math.min(Number(lim.total_cents), hard) - u.total),
      used: u,
      approved: true,
    };
  });
}

/** Owner-only. Called from the admin API after a 2FA-verified session. */
export async function setLimits(category: SpendCategory, l: { daily: number; monthly: number; total: number }, actor: string) {
  const hard = Math.round(config().HARD_SPEND_CAP_USD * 100);
  for (const v of [l.daily, l.monthly, l.total]) if (!Number.isInteger(v) || v < 0) throw new Error("limits must be non-negative integers (cents)");
  if (l.daily > l.monthly || l.monthly > l.total) throw new Error("daily ≤ monthly ≤ total required");
  if (l.total > hard) throw new Error(`total exceeds server hard cap (${hard} cents). Raise HARD_SPEND_CAP_USD on the server to allow more.`);
  await q(
    `UPDATE spend_limits SET daily_cents=$2, monthly_cents=$3, total_cents=$4, approved_by=$5, approved_at=now(), updated_at=now() WHERE category=$1`,
    [category, l.daily, l.monthly, l.total, actor],
  );
  await audit(actor, "spend.limits.set", category, l);
}
export async function getLimits() {
  return q(`SELECT * FROM spend_limits ORDER BY category`, [], db());
}
