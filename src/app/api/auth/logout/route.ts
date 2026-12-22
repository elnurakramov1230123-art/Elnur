import { json, sameOrigin } from "@/lib/http";
import { logoutCustomer } from "@/lib/auth/session";
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  await logoutCustomer();
  return json({ ok: true });
}
