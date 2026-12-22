import { json, sameOrigin, clientIp, errorResponse } from "@/lib/http";
import { registerCustomer, startCustomerSession } from "@/lib/auth/session";
import { allow } from "@/lib/ratelimit";
import { getLang } from "@/lib/i18n";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  if (!(await allow(`reg:${clientIp(req)}`, 10, 3600))) return json({ error: "rate_limited" }, 429);
  const b = await req.json().catch(() => ({}));
  if (typeof b.email !== "string" || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email) || typeof b.password !== "string") return json({ error: "invalid" }, 400);
  if (!b.adult) return json({ error: "adult_required" }, 400);
  try {
    const id = await registerCustomer(b.email, b.password, String(b.name ?? "").slice(0, 80), await getLang());
    await startCustomerSession(id);
    return json({ ok: true });
  } catch (e: any) {
    if (["email_taken", "password_too_short"].includes(e.message)) return json({ error: e.message }, 400);
    return errorResponse(e);
  }
}
