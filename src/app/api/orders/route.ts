import { json, sameOrigin, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { createOrder, listCustomerOrders } from "@/lib/orders";
import { q } from "@/lib/db";
import { allow } from "@/lib/ratelimit";

export async function GET() {
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  return json(await listCustomerOrders(me.id));
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  if (!(await allow(`order:${me.id}`, 10, 3600))) return json({ error: "rate_limited" }, 429);
  const b = await req.json().catch(() => ({}));
  const utm: Record<string, string> = {};
  for (const k of ["source", "campaign", "medium", "content"]) if (typeof b.utm?.[k] === "string") utm[k] = b.utm[k].slice(0, 100);
  try {
    const o = await createOrder({ customerId: me.id, tariffCode: String(b.tariff), styleCodes: Array.isArray(b.styles) ? b.styles.map(String) : [], channel: "web", utm });
    await q(`INSERT INTO funnel_events(customer_id, order_id, step, channel, utm) VALUES ($1,$2,'order_created','web',$3)`, [me.id, o.id, JSON.stringify(utm)]);
    return json({ id: o.id, number: Number(o.number) });
  } catch (e) {
    return errorResponse(e);
  }
}
