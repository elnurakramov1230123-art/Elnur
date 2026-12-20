import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { resetDb, teardown, payableOrder, configurePayme, auth, JPEG } from "./helpers";
import { setOnPaid, handleRpc } from "../src/lib/payments/payme";
import { submitReceipt, decideCardPayment, CardError, pendingFor } from "../src/lib/payments/card";
import { getOrder, cancelOrder, OrderError } from "../src/lib/orders";
import { setSecret } from "../src/lib/secrets";
import { q, one } from "../src/lib/db";
import { handleUpdate } from "../src/lib/telegram/bot";

const onPaid = vi.fn(async (_: string) => {});

beforeAll(async () => {
  await resetDb();
  setOnPaid(onPaid);
});
afterAll(teardown);

describe("card transfer payments", () => {
  it("refuses receipts until the owner has set a card", async () => {
    const { cid, order } = await payableOrder();
    await expect(submitReceipt(order.id, cid, JPEG, "web")).rejects.toBeInstanceOf(CardError);
    await setSecret("card_number", "8600 1234 5678 9012", "test");
    await setSecret("card_holder", "ELNUR A.", "test");
  });

  it("a receipt alone never marks the order paid", async () => {
    const { cid, order } = await payableOrder();
    const p = await submitReceipt(order.id, cid, JPEG, "web");
    expect(p.status).toBe("pending");
    expect((await getOrder(order.id))!.status).toBe("awaiting_payment");
    expect(onPaid).not.toHaveBeenCalledWith(order.id);
    // second receipt while the first is being checked is refused
    await expect(submitReceipt(order.id, cid, JPEG, "web")).rejects.toMatchObject({ code: "receipt_pending" });
    // and the customer cannot cancel while the owner checks the money
    await expect(cancelOrder(order.id, cid)).rejects.toBeInstanceOf(OrderError);
    // non-image is rejected
    const { cid: c2, order: o2 } = await payableOrder();
    await expect(submitReceipt(o2.id, c2, Buffer.from("<html>"), "web")).rejects.toThrow();
  });

  it("owner confirmation marks paid once and starts generation", async () => {
    const { cid, order } = await payableOrder("STANDARD");
    const p = await submitReceipt(order.id, cid, JPEG, "telegram");
    const r1 = await decideCardPayment(p.id, "confirm", "owner:test");
    expect(r1.status).toBe("confirmed");
    const o = await getOrder(order.id);
    expect(o!.status).toBe("paid");
    expect(onPaid).toHaveBeenCalledWith(order.id);
    const calls = onPaid.mock.calls.filter((c) => c[0] === order.id).length;
    // pressing the button again changes nothing
    const r2 = await decideCardPayment(p.id, "confirm", "owner:test");
    expect(r2.status).toBe("confirmed");
    expect(onPaid.mock.calls.filter((c) => c[0] === order.id).length).toBe(calls);
    // a later receipt for a paid order is refused
    await expect(submitReceipt(order.id, cid, JPEG, "web")).rejects.toMatchObject({ code: "not_awaiting_payment" });
    // revenue includes confirmed transfers, with no processor fee
    const { summary, periodOf } = await import("../src/lib/metrics");
    const s = await summary(periodOf("day"));
    expect(s.cardReceived).toBeGreaterThanOrEqual(99000);
    expect(s.paymentFees).toBe(0);
  });

  it("rejection keeps the order unpaid and allows a new receipt", async () => {
    const { cid, order } = await payableOrder();
    const p = await submitReceipt(order.id, cid, JPEG, "web");
    expect((await decideCardPayment(p.id, "reject", "owner:test")).status).toBe("rejected");
    expect((await getOrder(order.id))!.status).toBe("awaiting_payment");
    expect(await pendingFor(order.id)).toBeNull();
    const p2 = await submitReceipt(order.id, cid, JPEG, "web");
    expect(p2.status).toBe("pending");
  });

  it("confirming after the order was paid via Payme flags a conflict for a manual refund", async () => {
    await configurePayme();
    const { cid, order } = await payableOrder();
    const p = await submitReceipt(order.id, cid, JPEG, "web");
    // Payme cannot start while a receipt is pending? It can: the customer may pay twice. Simulate Payme paying.
    const amount = Number(order.amount_tiyin);
    const id = "card-conflict-" + Date.now();
    await handleRpc(JSON.stringify({ id: 1, method: "CreateTransaction", params: { id, time: Date.now(), amount, account: { order_id: order.id } } }), auth());
    await handleRpc(JSON.stringify({ id: 2, method: "PerformTransaction", params: { id } }), auth());
    expect((await getOrder(order.id))!.status).toBe("paid");
    const r = await decideCardPayment(p.id, "confirm", "owner:test");
    expect(r.status).toBe("conflict");
    const esc = await one(`SELECT * FROM escalations WHERE kind='card_conflict' AND order_id=$1`, [order.id]);
    expect(esc).toBeTruthy();
  });

  it("only the owner's Telegram chat can confirm", async () => {
    await setSecret("telegram_owner_chat_id", "111", "test");
    const { cid, order } = await payableOrder();
    const p = await submitReceipt(order.id, cid, JPEG, "telegram");
    await handleUpdate({ callback_query: { id: "x", from: { id: 999 }, message: { chat: { id: 999 }, message_id: 5 }, data: `cardok:${p.id}` } });
    expect((await getOrder(order.id))!.status).toBe("awaiting_payment");
    // forged chat id with a different sender is also refused
    await handleUpdate({ callback_query: { id: "y", from: { id: 999 }, message: { chat: { id: 111 }, message_id: 5 }, data: `cardok:${p.id}` } });
    expect((await getOrder(order.id))!.status).toBe("awaiting_payment");
    await handleUpdate({ callback_query: { id: "z", from: { id: 111 }, message: { chat: { id: 111 }, message_id: 5 }, data: `cardok:${p.id}` } });
    expect((await getOrder(order.id))!.status).toBe("paid");
    const a = await q(`SELECT actor FROM audit_log WHERE action='card.confirmed' AND target=$1`, [order.id]);
    expect(a[0].actor).toBe("owner:telegram:111");
  });

  it("customer deleting photos keeps receipts; retention removes them later", async () => {
    const { cid, order } = await payableOrder();
    await submitReceipt(order.id, cid, JPEG, "web");
    const { deleteOrderFiles } = await import("../src/lib/storage");
    await deleteOrderFiles(order.id, "all", "customer");
    const left = await one<{ n: string }>(`SELECT COUNT(*) n FROM order_files WHERE order_id=$1 AND role='receipt' AND deleted_at IS NULL`, [order.id]);
    expect(Number(left!.n)).toBe(1);
  });
});
