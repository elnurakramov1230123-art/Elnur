import { json, sameOrigin, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { getCustomerOrder } from "@/lib/orders";
import { deleteOrderFiles } from "@/lib/storage";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  try {
    const o = await getCustomerOrder(id, me.id);
    if (!o) return json({ error: "not_found" }, 404);
    if (["paid", "generating"].includes(o.status)) return json({ error: "in_progress" }, 409);
    return json({ deleted: await deleteOrderFiles(id, "all", `customer:${me.id}`) });
  } catch (e) {
    return errorResponse(e);
  }
}
