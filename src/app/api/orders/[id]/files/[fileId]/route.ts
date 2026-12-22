import { currentCustomer } from "@/lib/auth/session";
import { getCustomerOrder } from "@/lib/orders";
import { readOrderFile } from "@/lib/storage";

// Results are served only to the owning customer, never from a public URL.
export async function GET(_: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const me = await currentCustomer();
  if (!me) return new Response("unauthorized", { status: 401 });
  const { id, fileId } = await params;
  const o = await getCustomerOrder(id, me.id);
  if (!o) return new Response("not found", { status: 404 });
  const f = await readOrderFile(id, fileId);
  if (!f) return new Response("not found", { status: 404 });
  return new Response(new Uint8Array(f.data), { headers: { "Content-Type": f.mime, "Cache-Control": "private, no-store", "Content-Disposition": `inline; filename="nur-beauty-${fileId.slice(0, 8)}.jpg"` } });
}
