import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSecret } from "@/lib/secrets";
import { safeEqual } from "@/lib/crypto";
import { enqueueNotify } from "@/lib/queue";

// Instagram messaging + comments webhooks (Meta). Verification handshake on GET.
export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = await getSecret("meta_verify_token");
  if (u.searchParams.get("hub.mode") === "subscribe" && token && safeEqual(u.searchParams.get("hub.verify_token") ?? "", token)) {
    return new NextResponse(u.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new NextResponse("forbidden", { status: 403 });
}

export async function POST(req: Request) {
  const raw = await req.text();
  const secret = await getSecret("meta_app_secret");
  const sig = req.headers.get("x-hub-signature-256") ?? "";
  if (!secret) return new NextResponse("not configured", { status: 503 });
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  if (!safeEqual(sig, expected)) return new NextResponse("bad signature", { status: 403 });
  const body = JSON.parse(raw);
  for (const entry of body.entry ?? []) {
    for (const m of entry.messaging ?? []) {
      if (m.message?.text && !m.message.is_echo) await enqueueNotify("ig_message", { from: m.sender.id, text: String(m.message.text).slice(0, 2000) }, `ig-${m.message.mid}`);
    }
    for (const c of entry.changes ?? []) {
      if (c.field === "comments" && c.value?.id && c.value?.text) await enqueueNotify("ig_comment", { commentId: c.value.id, text: String(c.value.text).slice(0, 1000), from: c.value.from?.id }, `igc-${c.value.id}`);
    }
  }
  return NextResponse.json({ ok: true });
}
