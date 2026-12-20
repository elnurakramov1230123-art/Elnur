import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { resetDb, teardown, payableOrder, configurePayme, auth } from "./helpers";
import { handleRpc, setOnPaid, TIMEOUT_MS, checkoutUrl } from "../src/lib/payments/payme";
import { getOrder } from "../src/lib/orders";
import { q, one } from "../src/lib/db";

const onPaid = vi.fn(async () => {});
const rpc = (method: string, params: object, key?: string) => handleRpc(JSON.stringify({ id: 1, method, params }), auth(key));

beforeAll(async () => {
  await resetDb();
  await configurePayme();
  setOnPaid(onPaid);
});
afterAll(teardown);

describe("Payme Merchant API (sandbox)", () => {
  it("rejects bad credentials and malformed JSON", async () => {
    const { order } = await payableOrder();
    const r: any = await rpc("CheckPerformTransaction", { amount: Number(order.amount_tiyin), account: { order_id: order.id } }, "wrong");
    expect(r.error.code).toBe(-32504);
    const bad: any = await handleRpc("{not json", auth());
    expect(bad.error.code).toBe(-32700);
    const unknown: any = await rpc("Hack", {});
    expect(unknown.error.code).toBe(-32601);
  });

  it("validates order and amount", async () => {
    const { order } = await payableOrder();
    expect(((await rpc("CheckPerformTransaction", { amount: 1, account: { order_id: order.id } })) as any).error.code).toBe(-31001);
    expect(((await rpc("CheckPerformTransaction", { amount: 4900000, account: { order_id: "00000000-0000-0000-0000-000000000000" } })) as any).error.code).toBe(-31050);
    expect(((await rpc("CheckPerformTransaction", { amount: Number(order.amount_tiyin), account: { order_id: order.id } })) as any).result).toEqual({ allow: true });
  });

  it("full happy path: create → perform → order paid; repeated callbacks are idempotent", async () => {
    const { order } = await payableOrder();
    const amount = Number(order.amount_tiyin);
    expect(amount).toBe(49000 * 100);
    const c1: any = await rpc("CreateTransaction", { id: "pm-1", time: Date.now(), amount, account: { order_id: order.id } });
    expect(c1.result.state).toBe(1);
    const c2: any = await rpc("CreateTransaction", { id: "pm-1", time: Date.now(), amount, account: { order_id: order.id } });
    expect(c2.result.create_time).toBe(c1.result.create_time);
    // A second, different transaction for the same order is refused (double payment protection).
    const other: any = await rpc("CreateTransaction", { id: "pm-2", time: Date.now(), amount, account: { order_id: order.id } });
    expect(other.error.code).toBe(-31052);

    const p1: any = await rpc("PerformTransaction", { id: "pm-1" });
    expect(p1.result.state).toBe(2);
    const p2: any = await rpc("PerformTransaction", { id: "pm-1" }); // Payme retries the notification
    expect(p2.result.perform_time).toBe(p1.result.perform_time);
    expect((await getOrder(order.id))!.status).toBe("paid");
    expect(onPaid).toHaveBeenCalledWith(order.id);

    const chk: any = await rpc("CheckTransaction", { id: "pm-1" });
    expect(chk.result).toMatchObject({ state: 2, transaction: "pm-1" });
    const st: any = await rpc("GetStatement", { from: 0, to: Date.now() + 1000 });
    expect(st.result.transactions.some((t: any) => t.id === "pm-1" && t.account.order_id === order.id)).toBe(true);
    // A paid order can't be paid again.
    expect(((await rpc("CheckPerformTransaction", { amount, account: { order_id: order.id } })) as any).error.code).toBe(-31051);
  });

  it("expires unperformed transactions after 12h", async () => {
    const { order } = await payableOrder();
    await rpc("CreateTransaction", { id: "pm-old", time: Date.now(), amount: Number(order.amount_tiyin), account: { order_id: order.id } });
    await q(`UPDATE payme_transactions SET create_time=create_time-$2 WHERE payme_id=$1`, ["pm-old", TIMEOUT_MS + 1000]);
    const p: any = await rpc("PerformTransaction", { id: "pm-old" });
    expect(p.error.code).toBe(-31008);
    expect((await one(`SELECT state, reason FROM payme_transactions WHERE payme_id='pm-old'`))).toMatchObject({ state: -1, reason: 4 });
    expect((await getOrder(order.id))!.status).toBe("awaiting_payment");
  });

  it("cancel before perform keeps the order payable; cancel after perform refunds", async () => {
    const { order } = await payableOrder();
    const amount = Number(order.amount_tiyin);
    await rpc("CreateTransaction", { id: "pm-c1", time: Date.now(), amount, account: { order_id: order.id } });
    const c: any = await rpc("CancelTransaction", { id: "pm-c1", reason: 3 });
    expect(c.result.state).toBe(-1);
    expect((await rpc("CancelTransaction", { id: "pm-c1", reason: 3 }) as any).result.state).toBe(-1);
    await rpc("CreateTransaction", { id: "pm-c2", time: Date.now(), amount, account: { order_id: order.id } });
    await rpc("PerformTransaction", { id: "pm-c2" });
    const r: any = await rpc("CancelTransaction", { id: "pm-c2", reason: 5 });
    expect(r.result.state).toBe(-2);
    expect((await getOrder(order.id))!.status).toBe("refunded");
    expect(await one(`SELECT status FROM refunds WHERE order_id=$1`, [order.id])).toMatchObject({ status: "done" });
  });

  it("refuses to cancel a delivered order without an approved refund", async () => {
    const { order } = await payableOrder();
    await rpc("CreateTransaction", { id: "pm-d", time: Date.now(), amount: Number(order.amount_tiyin), account: { order_id: order.id } });
    await rpc("PerformTransaction", { id: "pm-d" });
    await q(`UPDATE orders SET status='delivered' WHERE id=$1`, [order.id]);
    expect(((await rpc("CancelTransaction", { id: "pm-d", reason: 5 })) as any).error.code).toBe(-31007);
  });

  it("unknown transaction → -31003", async () => {
    expect(((await rpc("PerformTransaction", { id: "nope" })) as any).error.code).toBe(-31003);
  });

  it("builds a sandbox checkout link with order id and amount in tiyin", async () => {
    const { order } = await payableOrder();
    const url = await checkoutUrl(order, "ru");
    expect(url!.startsWith("https://checkout.test.paycom.uz/")).toBe(true);
    const decoded = Buffer.from(url!.split("/").pop()!, "base64").toString();
    expect(decoded).toContain(`ac.order_id=${order.id}`);
    expect(decoded).toContain(`a=4900000`);
  });
});
