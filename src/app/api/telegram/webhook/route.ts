import { NextResponse } from "next/server";
import { getSecret } from "@/lib/secrets";
import { safeEqual } from "@/lib/crypto";
import { handleUpdate } from "@/lib/telegram/bot";
import { redis } from "@/lib/queue";

export async function POST(req: Request) {
  const expected = await getSecret("telegram_webhook_secret");
  const got = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!expected || !safeEqual(got, expected)) return new NextResponse("forbidden", { status: 403 });
  const update = await req.json().catch(() => null);
  if (!update?.update_id) return NextResponse.json({ ok: true });
  // Telegram may redeliver; process each update once.
  const fresh = await redis().set(`tg:upd:${update.update_id}`, "1", "EX", 86400, "NX").catch(() => "OK");
  if (fresh !== "OK") return NextResponse.json({ ok: true });
  try {
    await handleUpdate(update);
  } catch (e) {
    console.error("telegram update", e);
  }
  return NextResponse.json({ ok: true });
}
