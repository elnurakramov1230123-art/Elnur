import { q, one } from "./db";
import { config } from "./config";
import { queue } from "./queue";

// All money in the dashboard is shown in UZS. USD costs are converted with USD_UZS_RATE.

export type Period = { from: Date; to: Date };
export function periodOf(kind: "day" | "week" | "month" | "all", now = new Date()): Period {
  const to = now;
  const from = new Date(now);
  if (kind === "day") from.setUTCDate(from.getUTCDate() - 1);
  else if (kind === "week") from.setUTCDate(from.getUTCDate() - 7);
  else if (kind === "month") from.setUTCMonth(from.getUTCMonth() - 1);
  else from.setUTCFullYear(2000);
  return { from, to };
}

export async function summary(p: Period) {
  const { USD_UZS_RATE: fx, PAYME_FEE_PERCENT: fee } = config();
  const pay = await one<{ received: string; refunded: string; n: string }>(
    `SELECT COALESCE(SUM(amount_tiyin) FILTER (WHERE state IN (2,-2)),0) received,
            COALESCE(SUM(amount_tiyin) FILTER (WHERE state=-2),0) refunded,
            COUNT(*) FILTER (WHERE state IN (2,-2)) n
     FROM payme_transactions WHERE mode='live' AND perform_time > 0 AND to_timestamp(perform_time/1000.0) BETWEEN $1 AND $2`,
    [p.from, p.to],
  );
  const card = await one<{ received: string; n: string }>(
    `SELECT COALESCE(SUM(amount_tiyin),0) received, COUNT(*) n FROM card_payments WHERE status='confirmed' AND decided_at BETWEEN $1 AND $2`,
    [p.from, p.to],
  );
  const spend = await q<{ category: string; cents: string }>(
    `SELECT category, COALESCE(SUM(amount_cents),0) cents FROM spend_ledger WHERE status='committed' AND created_at BETWEEN $1 AND $2 GROUP BY category`,
    [p.from, p.to],
  );
  const cents = (c: string) => Number(spend.find((s) => s.category === c)?.cents ?? 0);
  const toUzs = (c: number) => Math.round((c / 100) * fx);
  const ord = await one<{ orders: string; paid: string; delivered: string; customers_new: string; repeat: string }>(
    `WITH paid AS (SELECT * FROM orders WHERE paid_at BETWEEN $1 AND $2)
     SELECT (SELECT COUNT(*) FROM orders WHERE created_at BETWEEN $1 AND $2) orders,
            (SELECT COUNT(*) FROM paid) paid,
            (SELECT COUNT(*) FROM orders WHERE delivered_at BETWEEN $1 AND $2) delivered,
            (SELECT COUNT(DISTINCT p.customer_id) FROM paid p WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=p.customer_id AND o.paid_at < $1)) customers_new,
            (SELECT COUNT(*) FROM paid p WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=p.customer_id AND o.paid_at < p.paid_at)) repeat`,
    [p.from, p.to],
  );
  const visits = await one<{ n: string }>(`SELECT COUNT(DISTINCT COALESCE(session_id, customer_id::text)) n FROM funnel_events WHERE step='visit' AND created_at BETWEEN $1 AND $2`, [p.from, p.to]);

  const paymeReceived = Number(pay!.received) / 100, cardReceived = Number(card!.received) / 100;
  const received = paymeReceived + cardReceived, refunded = Number(pay!.refunded) / 100;
  const nPayments = Number(pay!.n) + Number(card!.n);
  const ads = toUzs(cents("ads")), gen = toUzs(cents("generation")), llm = toUzs(cents("llm"));
  const fees = Math.round((paymeReceived * fee) / 100);
  const net = received - refunded;
  const paidN = Number(ord!.paid), newCustomers = Number(ord!.customers_new);
  return {
    revenue: net,
    received,
    refunded,
    paymentFees: fees,
    adSpend: ads,
    generationCost: gen,
    llmCost: llm,
    contributionMargin: net - fees - ads - gen - llm,
    orders: Number(ord!.orders),
    paidOrders: paidN,
    delivered: Number(ord!.delivered),
    avgCheck: nPayments ? Math.round(received / nPayments) : 0,
    cardReceived,
    cac: newCustomers ? Math.round(ads / newCustomers) : null,
    roas: ads ? +(net / ads).toFixed(2) : null,
    conversion: Number(visits!.n) ? +((paidN / Number(visits!.n)) * 100).toFixed(2) : null,
    repeatPurchases: Number(ord!.repeat),
    newPayingCustomers: newCustomers,
  };
}

export async function daily(days = 30) {
  return q<{ day: string; revenue: string; orders: string; ad_cents: string }>(
    `WITH d AS (SELECT generate_series((now() AT TIME ZONE 'Asia/Tashkent')::date - ($1::int - 1), (now() AT TIME ZONE 'Asia/Tashkent')::date, '1 day')::date AS day)
     SELECT d.day::text,
       COALESCE((SELECT SUM(amount_tiyin)/100 FROM payme_transactions t WHERE t.mode='live' AND t.state=2 AND (to_timestamp(t.perform_time/1000.0) AT TIME ZONE 'Asia/Tashkent')::date=d.day),0)
       + COALESCE((SELECT SUM(amount_tiyin)/100 FROM card_payments cp WHERE cp.status='confirmed' AND (cp.decided_at AT TIME ZONE 'Asia/Tashkent')::date=d.day),0) revenue,
       (SELECT COUNT(*) FROM orders o WHERE o.paid_at IS NOT NULL AND (o.paid_at AT TIME ZONE 'Asia/Tashkent')::date=d.day) orders,
       COALESCE((SELECT SUM(amount_cents) FROM spend_ledger s WHERE s.category='ads' AND s.status='committed' AND (s.created_at AT TIME ZONE 'Asia/Tashkent')::date=d.day),0) ad_cents
     FROM d ORDER BY d.day`,
    [days],
  );
}

export async function funnel(p: Period) {
  return q<{ step: string; n: string }>(
    `SELECT step, COUNT(DISTINCT COALESCE(order_id::text, session_id, customer_id::text)) n FROM funnel_events WHERE created_at BETWEEN $1 AND $2 GROUP BY step`,
    [p.from, p.to],
  );
}

export async function creatives() {
  return q(
    `SELECT c.id, c.hypothesis, c.lang, c.status, c.stop_reason,
       COALESCE(SUM(i.spend_cents),0) spend_cents, COALESCE(SUM(i.impressions),0) impressions, COALESCE(SUM(i.clicks),0) clicks,
       (SELECT COUNT(*) FROM orders o WHERE o.paid_at IS NOT NULL AND o.utm->>'campaign' = c.id::text) paid_orders,
       (SELECT COALESCE(SUM(o.amount_tiyin)/100,0) FROM orders o WHERE o.paid_at IS NOT NULL AND o.status<>'refunded' AND o.utm->>'campaign' = c.id::text) revenue
     FROM ad_campaigns c LEFT JOIN ad_insights i ON i.campaign_id=c.id GROUP BY c.id ORDER BY c.created_at DESC`,
  );
}

export async function health() {
  const out: Record<string, unknown> = {};
  try {
    await one(`SELECT 1`);
    out.db = "ok";
  } catch (e) {
    out.db = String(e);
  }
  try {
    const counts = await queue("generation").getJobCounts("waiting", "active", "failed", "delayed");
    out.generationQueue = counts;
  } catch (e) {
    out.redis = String(e);
  }
  const last = await one<{ created_at: Date }>(`SELECT created_at FROM audit_log WHERE actor='agent:director' ORDER BY id DESC LIMIT 1`).catch(() => null);
  out.directorLastRun = last?.created_at ?? null;
  const stuck = await one<{ n: string }>(`SELECT COUNT(*) n FROM orders WHERE status IN ('paid','generating') AND updated_at < now() - interval '2 hours'`);
  out.stuckOrders = Number(stuck!.n);
  out.openEscalations = Number((await one<{ n: string }>(`SELECT COUNT(*) n FROM escalations WHERE status='open'`))!.n);
  return out;
}
