import { PoolClient } from "pg";
import { tx, one, q } from "../db";
import { getSecret } from "../secrets";
import { getSetting } from "../settings";
import { safeEqual } from "../crypto";
import { transition, Order } from "../orders";
import { audit } from "../audit";
import { config } from "../config";

// Payme Business — Merchant API (JSON-RPC 2.0, server-to-server).
// Payme calls POST /api/payme with Basic auth "Paycom:<key>". We never see card
// data; payment is confirmed only by PerformTransaction from Payme itself.

export const TIMEOUT_MS = 12 * 60 * 60 * 1000; // Payme: unperformed transactions expire after 12h

type Msg = { ru: string; uz: string; en: string };
const m = (ru: string, uz: string, en: string): Msg => ({ ru, uz, en });

export class PaymeError extends Error {
  constructor(public code: number, public msg: Msg, public data?: string) {
    super(msg.en);
  }
}
const E = {
  auth: () => new PaymeError(-32504, m("Недостаточно привилегий", "Ruxsat yo'q", "Insufficient privileges")),
  parse: () => new PaymeError(-32700, m("Ошибка разбора JSON", "JSON xatosi", "Parse error")),
  method: () => new PaymeError(-32601, m("Метод не найден", "Metod topilmadi", "Method not found")),
  request: () => new PaymeError(-32600, m("Неверный запрос", "Noto'g'ri so'rov", "Invalid request")),
  amount: () => new PaymeError(-31001, m("Неверная сумма", "Noto'g'ri summa", "Wrong amount")),
  notFound: () => new PaymeError(-31003, m("Транзакция не найдена", "Tranzaksiya topilmadi", "Transaction not found")),
  cantPerform: () => new PaymeError(-31008, m("Невозможно выполнить операцию", "Amalni bajarib bo'lmaydi", "Unable to perform operation")),
  cantCancel: () => new PaymeError(-31007, m("Услуга уже оказана, отмена невозможна", "Xizmat ko'rsatilgan, bekor qilib bo'lmaydi", "Service already delivered; cannot cancel")),
  orderNotFound: () => new PaymeError(-31050, m("Заказ не найден", "Buyurtma topilmadi", "Order not found"), "order_id"),
  orderState: () => new PaymeError(-31051, m("Заказ не ожидает оплаты", "Buyurtma to'lovni kutmayapti", "Order is not awaiting payment"), "order_id"),
  orderBusy: () => new PaymeError(-31052, m("По заказу уже есть платёж", "Buyurtma bo'yicha to'lov mavjud", "Order already has a pending payment"), "order_id"),
};

export async function currentMode(): Promise<"test" | "live"> {
  return (await getSetting<string>("payme_mode")) === "live" ? "live" : "test";
}

export async function checkAuth(header: string | null): Promise<boolean> {
  if (!header?.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString();
  const idx = decoded.indexOf(":");
  if (idx < 0) return false;
  const login = decoded.slice(0, idx), pass = decoded.slice(idx + 1);
  const mode = await currentMode();
  const key = await getSecret(mode === "live" ? "payme_live_key" : "payme_test_key");
  if (!key) return false;
  return login === "Paycom" && safeEqual(pass, key);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadPayableOrder(c: PoolClient, account: any, amount: number): Promise<Order> {
  const orderId = account?.order_id;
  if (typeof orderId !== "string" || !UUID_RE.test(orderId)) throw E.orderNotFound();
  const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 FOR UPDATE`, [orderId], c);
  if (!o) throw E.orderNotFound();
  if (o.status !== "awaiting_payment") throw E.orderState();
  if (!Number.isInteger(amount) || amount !== Number(o.amount_tiyin)) throw E.amount();
  return o;
}

type Tx = { payme_id: string; order_id: string; amount_tiyin: string; state: number; payme_time: string; create_time: string; perform_time: string; cancel_time: string; reason: number | null };

function txView(t: Tx) {
  return {
    create_time: Number(t.create_time),
    perform_time: Number(t.perform_time),
    cancel_time: Number(t.cancel_time),
    transaction: t.payme_id,
    state: t.state,
    reason: t.reason,
  };
}

async function cancelExpired(c: PoolClient, t: Tx, now: number) {
  await q(`UPDATE payme_transactions SET state=-1, cancel_time=$2, reason=4 WHERE payme_id=$1 AND state=1`, [t.payme_id, now], c);
  await audit("payme", "payme.timeout", t.order_id, { payme_id: t.payme_id }, c);
}

const EXPIRED = Symbol("expired");

export async function handle(method: string, params: any, now = Date.now()): Promise<unknown> {
  const r = await dispatch(method, params, now);
  if (r === EXPIRED) throw E.cantPerform();
  return r;
}

async function dispatch(method: string, params: any, now: number): Promise<unknown> {
  switch (method) {
    case "CheckPerformTransaction":
      return tx(async (c) => {
        await loadPayableOrder(c, params?.account, params?.amount);
        const busy = await one(`SELECT 1 FROM payme_transactions WHERE order_id=$1 AND state IN (1,2)`, [params.account.order_id], c);
        if (busy) throw E.orderBusy();
        return { allow: true };
      });

    case "CreateTransaction":
      return tx(async (c) => {
        if (typeof params?.id !== "string" || !Number.isInteger(params?.time)) throw E.request();
        const existing = await one<Tx>(`SELECT * FROM payme_transactions WHERE payme_id=$1 FOR UPDATE`, [params.id], c);
        if (existing) {
          if (existing.state !== 1) throw E.cantPerform();
          if (now - Number(existing.create_time) > TIMEOUT_MS) {
            await cancelExpired(c, existing, now);
            return EXPIRED; // commit the cancellation, then report the error
          }
          return { create_time: Number(existing.create_time), transaction: existing.payme_id, state: existing.state };
        }
        const o = await loadPayableOrder(c, params.account, params.amount);
        const busy = await one(`SELECT 1 FROM payme_transactions WHERE order_id=$1 AND state IN (1,2)`, [o.id], c);
        if (busy) throw E.orderBusy();
        const mode = await currentMode();
        const t = await one<Tx>(
          `INSERT INTO payme_transactions(payme_id, order_id, amount_tiyin, state, payme_time, create_time, mode)
           VALUES ($1,$2,$3,1,$4,$5,$6) RETURNING *`,
          [params.id, o.id, params.amount, params.time, now, mode],
          c,
        );
        await audit("payme", "payme.create", o.id, { payme_id: params.id, amount: params.amount, mode }, c);
        return { create_time: Number(t!.create_time), transaction: t!.payme_id, state: 1 };
      });

    case "PerformTransaction":
      return tx(async (c) => {
        const t = await one<Tx>(`SELECT * FROM payme_transactions WHERE payme_id=$1 FOR UPDATE`, [params?.id], c);
        if (!t) throw E.notFound();
        if (t.state === 2) return { transaction: t.payme_id, perform_time: Number(t.perform_time), state: 2 };
        if (t.state !== 1) throw E.cantPerform();
        if (now - Number(t.create_time) > TIMEOUT_MS) {
          await cancelExpired(c, t, now);
          return EXPIRED;
        }
        const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 FOR UPDATE`, [t.order_id], c);
        if (!o || o.status !== "awaiting_payment" || Number(o.amount_tiyin) !== Number(t.amount_tiyin)) throw E.cantPerform();
        await q(`UPDATE payme_transactions SET state=2, perform_time=$2 WHERE payme_id=$1`, [t.payme_id, now], c);
        await transition(c, o.id, "paid", "payme", { payme_id: t.payme_id });
        await q(`INSERT INTO funnel_events(order_id, customer_id, step, channel) VALUES ($1,$2,'paid',$3)`, [o.id, o.customer_id, o.channel], c);
        return { transaction: t.payme_id, perform_time: now, state: 2 };
      }).then(async (r) => {
        if (r === EXPIRED) return r;
        // Outside the DB transaction: enqueue generation + notify. Idempotent by jobId.
        const t = await one<Tx>(`SELECT order_id FROM payme_transactions WHERE payme_id=$1`, [params.id]);
        if (t) await onPaid(t.order_id).catch((e) => console.error("onPaid", e));
        return r;
      });

    case "CancelTransaction":
      return tx(async (c) => {
        const t = await one<Tx>(`SELECT * FROM payme_transactions WHERE payme_id=$1 FOR UPDATE`, [params?.id], c);
        if (!t) throw E.notFound();
        const reason = Number.isInteger(params?.reason) ? params.reason : null;
        if (t.state === -1 || t.state === -2) return { transaction: t.payme_id, cancel_time: Number(t.cancel_time), state: t.state };
        if (t.state === 1) {
          await q(`UPDATE payme_transactions SET state=-1, cancel_time=$2, reason=$3 WHERE payme_id=$1`, [t.payme_id, now, reason], c);
          const o = await one<Order>(`SELECT status FROM orders WHERE id=$1 FOR UPDATE`, [t.order_id], c);
          // Customer may retry payment: order stays payable.
          await audit("payme", "payme.cancel_before_perform", t.order_id, { reason, order_status: o?.status }, c);
          return { transaction: t.payme_id, cancel_time: now, state: -1 };
        }
        // state === 2: refund after payment.
        const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 FOR UPDATE`, [t.order_id], c);
        const approvedRefund = await one(`SELECT 1 FROM refunds WHERE order_id=$1 AND status='approved'`, [t.order_id], c);
        if (o!.status === "delivered" && !approvedRefund) throw E.cantCancel();
        await q(`UPDATE payme_transactions SET state=-2, cancel_time=$2, reason=$3 WHERE payme_id=$1`, [t.payme_id, now, reason], c);
        await q(`UPDATE refunds SET status='done' WHERE order_id=$1 AND status='approved'`, [t.order_id], c);
        if (!approvedRefund) {
          await q(`INSERT INTO refunds(order_id, amount_tiyin, reason, status, decided_by) VALUES ($1,$2,$3,'done','payme')`, [t.order_id, t.amount_tiyin, `payme cancel reason ${reason}`], c);
        }
        if (o!.status !== "refunded") await transition(c, o!.id, "refunded", "payme", { payme_id: t.payme_id, reason });
        return { transaction: t.payme_id, cancel_time: now, state: -2 };
      });

    case "CheckTransaction": {
      const t = await one<Tx>(`SELECT * FROM payme_transactions WHERE payme_id=$1`, [params?.id]);
      if (!t) throw E.notFound();
      return txView(t);
    }

    case "GetStatement": {
      if (!Number.isInteger(params?.from) || !Number.isInteger(params?.to)) throw E.request();
      const rows = await q<Tx>(`SELECT * FROM payme_transactions WHERE payme_time BETWEEN $1 AND $2 ORDER BY payme_time`, [params.from, params.to]);
      return {
        transactions: rows.map((t) => ({
          id: t.payme_id,
          time: Number(t.payme_time),
          amount: Number(t.amount_tiyin),
          account: { order_id: t.order_id },
          ...txView(t),
        })),
      };
    }
    default:
      throw E.method();
  }
}

/** Entry point used by the route. Always HTTP 200 with JSON-RPC body (Payme requirement). */
export async function handleRpc(rawBody: string, authHeader: string | null) {
  let id: unknown = null;
  try {
    let body: any;
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw E.parse();
    }
    id = body?.id ?? null;
    if (!(await checkAuth(authHeader))) throw E.auth();
    if (typeof body?.method !== "string") throw E.request();
    const result = await handle(body.method, body.params ?? {});
    return { jsonrpc: "2.0", id, result };
  } catch (e) {
    if (e instanceof PaymeError) return { jsonrpc: "2.0", id, error: { code: e.code, message: e.msg, data: e.data } };
    console.error("payme internal", e);
    return { jsonrpc: "2.0", id, error: { code: -32400, message: m("Системная ошибка", "Tizim xatosi", "System error") } };
  }
}

/** Hosted checkout link. Customer pays on Payme's page; we never touch card data. */
export async function checkoutUrl(order: Pick<Order, "id" | "amount_tiyin">, lang = "ru", returnUrl?: string) {
  const merchant = await getSecret("payme_merchant_id");
  if (!merchant) return null;
  const mode = await currentMode();
  const parts = [`m=${merchant}`, `ac.order_id=${order.id}`, `a=${Number(order.amount_tiyin)}`, `l=${lang === "uz" ? "uz" : lang === "en" ? "en" : "ru"}`];
  parts.push(`c=${returnUrl ?? `${config().APP_URL}/account/orders/${order.id}`}`);
  const base = mode === "live" ? "https://checkout.paycom.uz" : "https://checkout.test.paycom.uz";
  return `${base}/${Buffer.from(parts.join(";")).toString("base64")}`;
}

// Hook set by the worker/queue layer to avoid a circular import.
let onPaidHook: (orderId: string) => Promise<void> = async (orderId) => {
  const { enqueueGeneration, enqueueNotify } = await import("../queue");
  await enqueueGeneration(orderId);
  await enqueueNotify("payment_received", { orderId }, `paid-${orderId}`);
};
export function setOnPaid(fn: (orderId: string) => Promise<void>) {
  onPaidHook = fn;
}
async function onPaid(orderId: string) {
  await onPaidHook(orderId);
}
/** Same post-payment step for any payment method (Payme or confirmed card transfer). */
export async function runOnPaid(orderId: string) {
  await onPaidHook(orderId);
}
