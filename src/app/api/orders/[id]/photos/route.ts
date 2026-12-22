import { json, sameOrigin, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { getCustomerOrder, sourceCount } from "@/lib/orders";
import { saveOrderFile, deleteOneFile, UploadError, MAX_UPLOAD_BYTES } from "@/lib/storage";
import { checkSourcePhoto } from "@/lib/ai/vision";
import { IntegrationNotConfigured } from "@/lib/secrets";
import { SpendBlocked } from "@/lib/spend";
import { allow } from "@/lib/ratelimit";
import { q } from "@/lib/db";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  if (!(await allow(`upload:${me.id}`, 30, 3600))) return json({ error: "rate_limited" }, 429);
  try {
    const order = await getCustomerOrder(id, me.id);
    if (!order) return json({ error: "not_found" }, 404);
    if (order.status !== "draft") throw new UploadError("state");
    if ((await sourceCount(id)) >= 5) throw new UploadError("count");
    const form = await req.formData();
    const f = form.get("photo");
    if (!(f instanceof File)) return json({ error: "upload_type" }, 400);
    if (f.size > MAX_UPLOAD_BYTES) throw new UploadError("size");
    const data = Buffer.from(await f.arrayBuffer());
    const saved = await saveOrderFile(id, "source", data);
    try {
      const check = await checkSourcePhoto(id, data, saved.mime);
      if (!check.usable || !check.single_adult_face_visible || check.issues.includes("looks_underage")) {
        await deleteOneFile(id, saved.id, "agent:photo-check");
        return json({ error: "photo_rejected", advice: check.advice_ru || check.issues.join(", ") }, 422);
      }
    } catch (e) {
      // Pre-check is best-effort; every result is still QA'd before delivery.
      if (!(e instanceof IntegrationNotConfigured) && !(e instanceof SpendBlocked)) console.error("source check", e);
    }
    await q(`INSERT INTO funnel_events(customer_id, order_id, step, channel) VALUES ($1,$2,'photos_uploaded','web')`, [me.id, id]);
    return json({ ok: true, id: saved.id });
  } catch (e) {
    return errorResponse(e);
  }
}
