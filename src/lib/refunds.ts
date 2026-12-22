import { one, q } from "./db";
import { audit } from "./audit";
import { escalate } from "./escalations";

// Refund policy (enforced here, not by the LLM):
//  - order paid but not delivered, or qa_failed → auto-approved, full amount;
//  - delivered order → owner decides (escalation);
//  - anything else → rejected.
// Money goes back through Payme: the owner cancels the transaction in the Payme
// business cabinet, Payme then calls CancelTransaction and we mark it refunded.
export async function requestRefund(orderId: string, reason: string, actor: string) {
  const o = await one<{ status: string; amount_tiyin: string }>(`SELECT status, amount_tiyin FROM orders WHERE id=$1`, [orderId]);
  if (!o) return { status: "rejected", reason: "order not found" };
  const existing = await one(`SELECT status FROM refunds WHERE order_id=$1 AND status IN ('requested','approved','done')`, [orderId]);
  if (existing) return { status: existing.status, note: "refund already in progress" };
  if (["paid", "generating", "qa_failed"].includes(o.status)) {
    await q(`INSERT INTO refunds(order_id, amount_tiyin, reason, status, decided_by) VALUES ($1,$2,$3,'approved','policy:auto')`, [orderId, o.amount_tiyin, reason]);
    await audit(actor, "refund.approved", orderId, { reason });
    const byCard = await one(`SELECT 1 FROM card_payments WHERE order_id=$1 AND status='confirmed'`, [orderId]);
    await escalate(
      "refund_to_execute",
      orderId,
      byCard
        ? `Возврат одобрен по политике. Заказ оплачен переводом на карту: верните деньги переводом и отметьте возврат в админке. Причина: ${reason}`
        : `Возврат одобрен по политике. Отмените транзакцию в кабинете Payme Business. Причина: ${reason}`,
    );
    return { status: "approved", note: "Refund approved; money returns to the card via Payme, usually within a few business days." };
  }
  if (o.status === "delivered") {
    await q(`INSERT INTO refunds(order_id, amount_tiyin, reason, status) VALUES ($1,$2,$3,'requested')`, [orderId, o.amount_tiyin, reason]);
    await escalate("refund_review", orderId, `Клиент просит возврат за выполненный заказ: ${reason}`);
    return { status: "requested", note: "The owner will review this request." };
  }
  return { status: "rejected", reason: `order status ${o.status} is not refundable (nothing was paid)` };
}
