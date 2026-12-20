import { json, sameOrigin, clientIp } from "@/lib/http";
import { loginCustomer, startCustomerSession } from "@/lib/auth/session";
import { allow } from "@/lib/ratelimit";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  if (!(await allow(`login:${clientIp(req)}`, 20, 900))) return json({ error: "rate_limited" }, 429);
  const b = await req.json().catch(() => ({}));
  const id = typeof b.email === "string" && typeof b.password === "string" ? await loginCustomer(b.email, b.password) : null;
  if (!id) return json({ error: "invalid" }, 401);
  await startCustomerSession(id);
  return json({ ok: true });
}
