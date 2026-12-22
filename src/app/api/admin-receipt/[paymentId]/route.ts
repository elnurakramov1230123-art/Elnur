import { requireAdmin } from "@/lib/auth/session";
import { one } from "@/lib/db";
import { readOrderFile } from "@/lib/storage";

// Receipt image for the owner (admin session with 2FA only).
export async function GET(_: Request, { params }: { params: Promise<{ paymentId: string }> }) {
  if (!(await requireAdmin())) return new Response("unauthorized", { status: 401 });
  const { paymentId } = await params;
  const p = await one<{ order_id: string; receipt_file_id: string }>(`SELECT order_id, receipt_file_id FROM card_payments WHERE id=$1`, [paymentId]);
  if (!p?.receipt_file_id) return new Response("not found", { status: 404 });
  const f = await readOrderFile(p.order_id, p.receipt_file_id);
  if (!f) return new Response("not found", { status: 404 });
  return new Response(new Uint8Array(f.data), { headers: { "Content-Type": f.mime, "Cache-Control": "private, no-store" } });
}
