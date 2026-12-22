import { q } from "./db";
import { audit } from "./audit";
import { enqueueNotify } from "./queue";

/** Hand a problem to the owner: serious complaints, disputed payments, security, budget blocks. */
export async function escalate(kind: string, orderId: string | null, summary: string) {
  const rows = await q<{ id: string }>(`INSERT INTO escalations(kind, order_id, summary) VALUES ($1,$2,$3) RETURNING id`, [kind, orderId, summary]);
  await audit("system", "escalation", orderId, { kind, summary });
  await enqueueNotify("owner_alert", { text: `⚠️ ${kind}: ${summary}${orderId ? ` (заказ ${orderId})` : ""}` }).catch(() => {});
  return rows[0].id;
}
