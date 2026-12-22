import { json, sameOrigin, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { cancelOrder } from "@/lib/orders";
import { deleteOrderFiles } from "@/lib/storage";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const me = await currentCustomer();
  if (!me) return json({ error: "unauthorized" }, 401);
  const { id } = await params;
  try {
    await cancelOrder(id, me.id);
    await deleteOrderFiles(id, "all", `customer:${me.id}`);
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
