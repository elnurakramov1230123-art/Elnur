import { json } from "@/lib/http";
import { one } from "@/lib/db";
import { redis } from "@/lib/queue";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    await one("SELECT 1");
    await redis().ping();
    return json({ ok: true });
  } catch {
    return json({ ok: false }, 503);
  }
}
