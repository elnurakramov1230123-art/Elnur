import { json, sameOrigin, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { recordConsent } from "@/lib/orders";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  const b = await req.json().catch(() => ({}));
  try {
    await recordConsent((await params).id, me.id, b.marketing === true);
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
