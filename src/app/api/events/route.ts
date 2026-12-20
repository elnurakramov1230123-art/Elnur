import { json, sameOrigin, clientIp } from "@/lib/http";
import { q } from "@/lib/db";
import { allow } from "@/lib/ratelimit";
import { currentCustomer } from "@/lib/auth/session";

const STEPS = new Set(["visit", "order_page"]);
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  if (!(await allow(`ev:${clientIp(req)}`, 60, 60))) return json({ ok: true });
  const b = await req.json().catch(() => ({}));
  if (!STEPS.has(b.step) || typeof b.sid !== "string") return json({ error: "bad" }, 400);
  const utm: Record<string, string> = {};
  for (const k of ["source", "campaign", "medium", "content"]) if (typeof b.utm?.[k] === "string") utm[k] = b.utm[k].slice(0, 100);
  const me = await currentCustomer();
  await q(`INSERT INTO funnel_events(session_id, customer_id, step, channel, utm) VALUES ($1,$2,$3,'web',$4)`, [b.sid.slice(0, 64), me?.id ?? null, b.step, JSON.stringify(utm)]);
  return json({ ok: true });
}
