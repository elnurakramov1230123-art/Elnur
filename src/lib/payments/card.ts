import { tx, one, q } from "../db";
import { getSecret } from "../secrets";
import { saveOrderFile, deleteOneFile } from "../storage";
import { transition, Order, OrderError } from "../orders";
import { audit } from "../audit";
import { escalate } from "../escalations";
import { formatUzs } from "../catalog";

// Card-to-card transfer to the owner's card.
// The customer sends a receipt, but a receipt is only a hint: screenshots are easy
// to fake. The order becomes "paid" only when the owner, having seen the money in
// their own bank, presses Confirm (in Telegram or the admin panel). No card data of
// the customer is ever requested or stored.

export type CardPayment = {
  id: string; order_id: string; amount_tiyin: string; receipt_file_id: string | null; channel: string;
  status: "pending" | "confirmed" | "rejected" | "conflict"; decided_by: string | null; decided_at: Date | null; created_at: Date;
};

export const MAX_RECEIPTS_PER_ORDER = 5;

export async function cardDetails(): Promise<{ number: string; holder: string | null } | null> {
  const n = await getSecret("card_number");
  if (!n) return null;
  return { number: formatCard(n), holder: await getSecret("card_holder") };
}

export function formatCard(n: string) {
  const d = n.replace(/\D/g, "");
  return d.replace(/(.{4})(?=.)/g, "$1 ");
}

export function cardInstructions(card: { number: string; holder: string | null }, amountTiyin: number | string, orderNumber: string) {
  return [
    `Переведите ровно ${formatUzs(Number(amountTiyin) / 100)} на карту:`,
    card.number,
    card.holder ? `Получатель: ${card.holder}` : null,
    `В комментарии к переводу можно указать №${orderNumber}.`,
    "",
    "После перевода пришлите фото или скриншот чека. Мы проверим поступление денег и сразу начнём работу.",
    "Данные своей карты никому не сообщайте — они нам не нужны.",
  ].filter((x) => x !== null).join("\n");
}

export async function pendingFor(orderId: string) {
  return one<CardPayment>(`SELECT * FROM card_payments WHERE order_id=$1 AND status='pending'`, [orderId]);
}

export class CardError extends Error {
  constructor(public code: "not_configured" | "not_awaiting_payment" | "receipt_pending" | "too_many_receipts") {
    super(code);
  }
}

/** Customer uploads a receipt for an order awaiting payment. Owner is asked to confirm. */
export async function submitReceipt(orderId: string, customerId: string, data: Buffer, channel: "web" | "telegram") {
  if (!(await getSecret("card_number"))) throw new CardError("not_configured");
  const pre = await one<Order>(`SELECT * FROM orders WHERE id=$1 AND customer_id=$2`, [orderId, customerId]);
  if (!pre) throw new OrderError("not_found");
  if (pre.status !== "awaiting_payment") throw new CardError("not_awaiting_payment");
  // File is stored first (its own connection); removed again if the checks below refuse it.
  const file = await saveOrderFile(orderId, "receipt", data);
  const r = await tx(async (c) => {
    const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 AND customer_id=$2 FOR UPDATE`, [orderId, customerId], c);
    if (!o) throw new OrderError("not_found");
    if (o.status !== "awaiting_payment") throw new CardError("not_awaiting_payment");
    if (await one(`SELECT 1 FROM card_payments WHERE order_id=$1 AND status='pending'`, [orderId], c)) throw new CardError("receipt_pending");
    const n = await one<{ n: string }>(`SELECT COUNT(*) n FROM card_payments WHERE order_id=$1`, [orderId], c);
    if (Number(n!.n) >= MAX_RECEIPTS_PER_ORDER) throw new CardError("too_many_receipts");
    const p = await one<CardPayment>(
      `INSERT INTO card_payments(order_id, amount_tiyin, receipt_file_id, channel) VALUES ($1,$2,$3,$4) RETURNING *`,
      [orderId, o.amount_tiyin, file.id, channel],
      c,
    );
    await audit(`customer:${customerId}`, "card.receipt", orderId, { paymentId: p!.id }, c);
    await q(`INSERT INTO funnel_events(customer_id, order_id, step, channel) VALUES ($1,$2,'receipt',$3)`, [customerId, orderId, channel], c);
    return p!;
  }).catch(async (e) => {
    await deleteOneFile(orderId, file.id, "system:receipt-refused").catch(() => {});
    throw e;
  });
  const { enqueueNotify } = await import("../queue");
  await enqueueNotify("card_receipt", { paymentId: r.id }, `receipt-${r.id}`);
  return r;
}

/** Owner's decision. Idempotent: a second press returns the existing result. */
export async function decideCardPayment(paymentId: string, decision: "confirm" | "reject", actor: string) {
  const res = await tx(async (c) => {
    const p = await one<CardPayment>(`SELECT * FROM card_payments WHERE id=$1 FOR UPDATE`, [paymentId], c);
    if (!p) throw new OrderError("not_found");
    if (p.status !== "pending") return { payment: p, changed: false };
    const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 FOR UPDATE`, [p.order_id], c);
    let status: CardPayment["status"] = decision === "confirm" ? "confirmed" : "rejected";
    if (decision === "confirm") {
      if (o!.status === "awaiting_payment") {
        await transition(c, o!.id, "paid", actor, { method: "card", paymentId });
      } else {
        // Paid another way meanwhile (e.g. Payme) or cancelled: never double-charge silently.
        status = "conflict";
      }
    }
    const upd = await one<CardPayment>(
      `UPDATE card_payments SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1 RETURNING *`,
      [paymentId, status, actor],
      c,
    );
    await audit(actor, `card.${status}`, p.order_id, { paymentId, amount: p.amount_tiyin }, c);
    return { payment: upd!, changed: true, order: o! };
  });
  if (res.changed) {
    const { enqueueNotify } = await import("../queue");
    const p = res.payment;
    if (p.status === "confirmed") {
      const { runOnPaid } = await import("./payme");
      await runOnPaid(p.order_id);
    } else if (p.status === "rejected") {
      await enqueueNotify("card_rejected", { orderId: p.order_id }, `card-rej-${p.id}`);
    } else if (p.status === "conflict") {
      await escalate(
        "card_conflict",
        p.order_id,
        `Перевод ${formatUzs(Number(p.amount_tiyin) / 100)} подтверждён, но заказ уже в статусе «${res.order!.status}». Верните перевод клиенту вручную.`,
      );
    }
  }
  return res.payment;
}

/** Was this order paid by card transfer (for refunds and reports)? */
export async function paidByCard(orderId: string) {
  return one<CardPayment>(`SELECT * FROM card_payments WHERE order_id=$1 AND status='confirmed'`, [orderId]);
}
