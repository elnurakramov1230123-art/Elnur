import { json, sameOrigin, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { getCustomerOrder, markReadyForPayment } from "@/lib/orders";
import { checkoutUrl } from "@/lib/payments/payme";
import { q } from "@/lib/db";
import { cardDetails } from "@/lib/payments/card";
import { config } from "@/lib/config";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  try {
    const existing = await getCustomerOrder(id, me.id);
    if (!existing) return json({ error: "not_found" }, 404);
    const o = existing.status === "awaiting_payment" ? existing : await markReadyForPayment(id, me.id);
    // With card transfers enabled the order page shows both options; otherwise straight to Payme.
    const card = await cardDetails();
    const url = card ? `${config().APP_URL}/account/orders/${id}` : await checkoutUrl(o, me.lang);
    if (!url) return json({ error: "not_configured" }, 503);
    await q(`INSERT INTO funnel_events(customer_id, order_id, step, channel) VALUES ($1,$2,'invoice','web')`, [me.id, id]);
    return json({ url });
  } catch (e) {
    return errorResponse(e);
  }
}
