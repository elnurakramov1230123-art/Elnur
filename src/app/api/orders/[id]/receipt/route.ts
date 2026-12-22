import { json, sameOrigin, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { UploadError, MAX_UPLOAD_BYTES } from "@/lib/storage";
import { submitReceipt } from "@/lib/payments/card";
import { allow } from "@/lib/ratelimit";

// Customer uploads a transfer receipt. It does NOT mark the order paid:
// the owner confirms after seeing the money in their bank.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  if (!(await allow(`receipt:${me.id}`, 10, 3600))) return json({ error: "rate_limited" }, 429);
  try {
    const form = await req.formData();
    const f = form.get("receipt");
    if (!(f instanceof File)) return json({ error: "upload_type" }, 400);
    if (f.size > MAX_UPLOAD_BYTES) throw new UploadError("size");
    const p = await submitReceipt(id, me.id, Buffer.from(await f.arrayBuffer()), "web");
    return json({ ok: true, id: p.id });
  } catch (e) {
    return errorResponse(e);
  }
}
