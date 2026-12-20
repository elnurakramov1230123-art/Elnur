import { escalate } from "../escalations";
import { q, one } from "../db";
import { audit } from "../audit";
import { isKilled } from "../settings";
import { getSecret } from "../secrets";
import { enqueueGeneration, enqueueNotify } from "../queue";
import { purgeExpired } from "../storage";
import { remaining } from "../spend";
import { syncInsights, pauseAll, pause, OVERSPEND_FACTOR } from "../meta/ads";
import { summary, periodOf } from "../metrics";
import { config } from "../config";

// The director runs on a schedule in the worker (no open chat or owner's computer needed).
// Its decisions are deterministic code; it cannot raise budgets or prices.

export const STALE_STATS_HOURS = 3;
export const MIN_SPEND_TO_JUDGE_CENTS = 1500; // don't judge a campaign on less than $15
export const MIN_SALES_TO_JUDGE = 5; // never decide on one lucky sale

async function task(title: string, dedupeKey: string, details: object = {}) {
  await q(`INSERT INTO director_tasks(title, details, dedupe_key) VALUES ($1,$2,$3) ON CONFLICT (dedupe_key) DO NOTHING`, [title, JSON.stringify(details), dedupeKey]);
}

export async function guardAds(now = new Date()) {
  const active = await q<{ id: string; daily_budget_cents: string }>(`SELECT id, daily_budget_cents FROM ad_campaigns WHERE status='active'`);
  if (await isKilled()) {
    if (active.length) await pauseAll("kill switch", "agent:director");
    return "killed";
  }
  if (!active.length) return "idle";
  if (!(await getSecret("meta_access_token"))) return "not_configured";
  try {
    await syncInsights();
  } catch (e: any) {
    await audit("agent:director", "ads.sync_failed", null, { error: e.message });
  }
  // Stale statistics → stop spending blind.
  const fresh = await one<{ oldest: Date | null }>(
    `SELECT MIN(last) oldest FROM (SELECT c.id, MAX(i.fetched_at) last FROM ad_campaigns c LEFT JOIN ad_insights i ON i.campaign_id=c.id WHERE c.status='active' GROUP BY c.id) x`,
  );
  const oldest = fresh?.oldest ? new Date(fresh.oldest).getTime() : 0;
  if (now.getTime() - oldest > STALE_STATS_HOURS * 3600_000) {
    await pauseAll("stale ad statistics", "agent:director");
    await enqueueNotify("owner_alert", { text: "⏸ Реклама остановлена: статистика Meta не обновлялась более 3 часов." });
    return "paused_stale";
  }
  // Budget exhaustion.
  const r = await remaining("ads");
  const dailySum = active.reduce((s, c) => s + Number(c.daily_budget_cents), 0);
  if (!r.approved || r.total <= 0 || r.month <= 0 || r.day < dailySum * (OVERSPEND_FACTOR - 1)) {
    await pauseAll("budget limit reached", "agent:director");
    await enqueueNotify("owner_alert", { text: `⏸ Реклама остановлена: достигнут лимит бюджета (остаток сегодня $${(r.day / 100).toFixed(2)}, всего $${(r.total / 100).toFixed(2)}).` });
    return "paused_budget";
  }
  // Unprofitable campaigns: judged only on real paid orders.
  const perf = await q<{ id: string; spend: string; paid: string; revenue: string }>(
    `SELECT c.id, COALESCE(SUM(i.spend_cents),0) spend,
       (SELECT COUNT(*) FROM orders o WHERE o.paid_at IS NOT NULL AND o.status<>'refunded' AND o.utm->>'campaign'=c.id::text) paid,
       (SELECT COALESCE(SUM(o.amount_tiyin),0)/100 FROM orders o WHERE o.paid_at IS NOT NULL AND o.status<>'refunded' AND o.utm->>'campaign'=c.id::text) revenue
     FROM ad_campaigns c LEFT JOIN ad_insights i ON i.campaign_id=c.id WHERE c.status='active' GROUP BY c.id`,
  );
  const fx = config().USD_UZS_RATE;
  for (const p of perf) {
    const spendUzs = (Number(p.spend) / 100) * fx;
    const paid = Number(p.paid);
    if (Number(p.spend) >= MIN_SPEND_TO_JUDGE_CENTS && paid === 0 && Number(p.spend) >= 3 * MIN_SPEND_TO_JUDGE_CENTS) {
      await pause(p.id, "no paid orders after test spend", "agent:director", true);
    } else if (paid >= MIN_SALES_TO_JUDGE && Number(p.revenue) * 0.5 < spendUzs) {
      // Contribution after ~50% variable costs doesn't cover ad spend.
      await pause(p.id, "unprofitable: margin below ad spend", "agent:director", true);
    }
  }
  return "ok";
}

export async function guardOrders() {
  const paid = await q<{ id: string }>(`SELECT id FROM orders WHERE status='paid' AND updated_at < now() - interval '10 minutes'`);
  for (const o of paid) await enqueueGeneration(o.id, `recover-${Math.floor(Date.now() / 3600_000)}`);
  const stuck = await q<{ id: string }>(`SELECT id FROM orders WHERE status='generating' AND updated_at < now() - interval '2 hours'`);
  for (const o of stuck) await enqueueGeneration(o.id, `stuck-${Math.floor(Date.now() / 3600_000)}`);
  const failed = await q<{ id: string }>(`SELECT id FROM orders WHERE status='qa_failed' AND attempts < 2`);
  for (const o of failed) await enqueueGeneration(o.id, "auto-retry-1");
  if (paid.length + stuck.length) await audit("agent:director", "orders.recovered", null, { paid: paid.length, stuck: stuck.length });
  // One polite reminder for unpaid Telegram orders the customer started themselves.
  const unpaid = await q<{ id: string; customer_id: string }>(
    `SELECT o.id, o.customer_id FROM orders o WHERE o.status='awaiting_payment' AND o.channel='telegram'
       AND o.updated_at BETWEEN now() - interval '24 hours' AND now() - interval '3 hours'
       AND NOT EXISTS (SELECT 1 FROM funnel_events f WHERE f.order_id=o.id AND f.step='reminder')`,
  );
  for (const o of unpaid) {
    await q(`INSERT INTO funnel_events(order_id, customer_id, step, channel) VALUES ($1,$2,'reminder','telegram')`, [o.id, o.customer_id]);
    await enqueueNotify("payment_reminder", { orderId: o.id }, `remind-${o.id}`);
  }
  // Card receipts waiting for the owner too long: one escalation per payment.
  const waiting = await q<{ id: string; order_id: string; number: string }>(
    `SELECT cp.id, cp.order_id, o.number FROM card_payments cp JOIN orders o ON o.id=cp.order_id
     WHERE cp.status='pending' AND cp.created_at < now() - interval '2 hours'
       AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.kind='card_pending' AND e.order_id=cp.order_id AND e.created_at > cp.created_at)`,
  );
  for (const w of waiting) await escalate("card_pending", w.order_id, `Чек по заказу №${w.number} ждёт вашей проверки больше 2 часов. Клиент ждёт.`);
  return { recovered: paid.length + stuck.length, retried: failed.length, reminded: unpaid.length, receiptsWaiting: waiting.length };
}

export async function directorTick(now = new Date()) {
  const ads = await guardAds(now).catch(async (e) => {
    await audit("agent:director", "ads.guard_error", null, { error: String(e) });
    await pauseAll("director error", "agent:director").catch(() => {});
    return "error";
  });
  const orders = await guardOrders();
  const purged = await purgeExpired();
  const open = await one<{ n: string }>(`SELECT COUNT(*) n FROM escalations WHERE status='open'`);
  if (Number(open!.n) > 0) await task(`Открытых обращений к владельцу: ${open!.n}`, `esc-${now.toISOString().slice(0, 10)}`);
  await audit("agent:director", "tick", null, { ads, orders, purged });
  return { ads, orders, purged };
}

export async function dailyReport() {
  const s = await summary(periodOf("day"));
  const m = await summary(periodOf("month"));
  const fmt = (n: number | null) => (n === null ? "—" : new Intl.NumberFormat("ru-RU").format(Math.round(n)));
  const ads = await remaining("ads");
  return [
    "📊 NUR Beauty AI — отчёт за сутки",
    `Получено оплат: ${fmt(s.received)} сум (${s.paidOrders} заказов)`,
    `Возвраты: ${fmt(s.refunded)} сум`,
    `Реклама: ${fmt(s.adSpend)} · Генерация: ${fmt(s.generationCost)} · Claude: ${fmt(s.llmCost)} · Комиссии: ${fmt(s.paymentFees)}`,
    `Маржинальный доход: ${fmt(s.contributionMargin)} сум`,
    `Средний чек: ${fmt(s.avgCheck)} · CAC: ${fmt(s.cac)} · ROAS: ${s.roas ?? "—"} · Конверсия: ${s.conversion ?? "—"}%`,
    `За 30 дней: выручка ${fmt(m.revenue)}, маржинальный доход ${fmt(m.contributionMargin)} сум`,
    `Остаток рекламного бюджета: сегодня $${(ads.day / 100).toFixed(2)}, всего $${(ads.total / 100).toFixed(2)}`,
  ].join("\n");
}
