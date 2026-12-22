import { PoolClient } from "pg";
import { q, one, tx, Queryable, db } from "./db";
import { audit } from "./audit";
import { getTariff, listStyles } from "./catalog";

export type OrderStatus = "draft" | "awaiting_payment" | "paid" | "generating" | "qa_failed" | "delivered" | "cancelled" | "refunded";
export type Order = {
  id: string; number: string; customer_id: string; tariff_code: string; style_codes: string[]; amount_tiyin: string;
  status: OrderStatus; channel: string; consent_at: Date | null; marketing_consent: boolean; attempts: number; error: string | null;
  paid_at: Date | null; delivered_at: Date | null; created_at: Date;
};

// Allowed transitions. Anything else is a bug and is refused.
const NEXT: Record<OrderStatus, OrderStatus[]> = {
  draft: ["awaiting_payment", "cancelled"],
  awaiting_payment: ["paid", "cancelled", "draft"],
  paid: ["generating", "refunded"],
  generating: ["delivered", "qa_failed", "paid"],
  qa_failed: ["generating", "refunded", "delivered"],
  delivered: ["refunded", "generating"],
  cancelled: [],
  refunded: [],
};

export const CONSENT_TEXT =
  "Я подтверждаю, что на фото изображена я (или у меня есть согласие изображённого человека), мне есть 18 лет, и я разрешаю NUR Beauty AI обработать эти фото для выполнения заказа. Исходные фото удаляются автоматически.";

export async function createOrder(input: { customerId: string; tariffCode: string; styleCodes: string[]; channel: "web" | "telegram" | "instagram"; utm?: object }) {
  const t = await getTariff(input.tariffCode);
  if (!t) throw new OrderError("unknown_tariff");
  const styles = await listStyles(t.kind);
  const valid = new Set(styles.map((s) => s.code));
  const chosen = [...new Set(input.styleCodes)].filter((c) => valid.has(c)).slice(0, t.styles);
  if (chosen.length === 0) chosen.push(styles[0].code);
  const row = await one<Order>(
    `INSERT INTO orders(customer_id, tariff_code, style_codes, amount_tiyin, channel, utm) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [input.customerId, t.code, chosen, t.price_uzs * 100, input.channel, JSON.stringify(input.utm ?? {})],
  );
  await audit(`customer:${input.customerId}`, "order.create", row!.id, { tariff: t.code, styles: chosen });
  return row!;
}

export async function getOrder(id: string, c: Queryable = db()) {
  return one<Order>(`SELECT * FROM orders WHERE id=$1`, [id], c);
}
export async function getCustomerOrder(id: string, customerId: string) {
  return one<Order>(`SELECT * FROM orders WHERE id=$1 AND customer_id=$2`, [id, customerId]);
}
export async function listCustomerOrders(customerId: string) {
  return q<Order>(`SELECT * FROM orders WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 50`, [customerId]);
}

export async function transition(c: PoolClient | Queryable, orderId: string, to: OrderStatus, actor: string, extra: Record<string, unknown> = {}) {
  const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 FOR UPDATE`, [orderId], c);
  if (!o) throw new OrderError("not_found");
  if (o.status === to) return o;
  if (!NEXT[o.status].includes(to)) throw new OrderError(`bad_transition:${o.status}->${to}`);
  const sets = ["status=$2", "updated_at=now()"];
  if (to === "paid") sets.push("paid_at=COALESCE(paid_at, now())");
  if (to === "delivered") sets.push("delivered_at=now()");
  const r = await one<Order>(`UPDATE orders SET ${sets.join(",")} WHERE id=$1 RETURNING *`, [orderId, to], c);
  await audit(actor, "order.status", orderId, { from: o.status, to, ...extra }, c);
  return r!;
}

export async function recordConsent(orderId: string, customerId: string, marketing: boolean) {
  const r = await one<Order>(
    `UPDATE orders SET consent_at=now(), consent_text=$3, marketing_consent=$4, updated_at=now()
     WHERE id=$1 AND customer_id=$2 AND status IN ('draft','awaiting_payment') RETURNING *`,
    [orderId, customerId, CONSENT_TEXT, marketing],
  );
  if (!r) throw new OrderError("not_found");
  await audit(`customer:${customerId}`, "order.consent", orderId, { marketing });
  return r;
}

export async function sourceCount(orderId: string) {
  const r = await one<{ n: string }>(`SELECT count(*) n FROM order_files WHERE order_id=$1 AND role='source' AND deleted_at IS NULL`, [orderId]);
  return Number(r!.n);
}

/** Ready for payment: consent given and 1..10 source photos uploaded. */
export async function markReadyForPayment(orderId: string, customerId: string) {
  return tx(async (c) => {
    const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [orderId, customerId], c);
    if (!o) throw new OrderError("not_found");
    if (!o.consent_at) throw new OrderError("consent_required");
    const n = await sourceCount(orderId);
    if (n < 1) throw new OrderError("photos_required");
    return transition(c, orderId, "awaiting_payment", `customer:${customerId}`);
  });
}

export async function cancelOrder(orderId: string, customerId: string) {
  return tx(async (c) => {
    const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [orderId, customerId], c);
    if (!o) throw new OrderError("not_found");
    if (!["draft", "awaiting_payment"].includes(o.status)) throw new OrderError("cannot_cancel_paid");
    const active = await one(`SELECT 1 FROM payme_transactions WHERE order_id=$1 AND state IN (1,2)`, [orderId], c);
    if (active) throw new OrderError("payment_in_progress");
    const receipt = await one(`SELECT 1 FROM card_payments WHERE order_id=$1 AND status='pending'`, [orderId], c);
    if (receipt) throw new OrderError("payment_in_progress");
    return transition(c, orderId, "cancelled", `customer:${customerId}`);
  });
}

export class OrderError extends Error {
  constructor(public code: string) {
    super(code);
  }
}
