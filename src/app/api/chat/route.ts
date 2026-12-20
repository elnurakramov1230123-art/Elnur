import { cookies } from "next/headers";
import { json, sameOrigin, clientIp, errorResponse } from "@/lib/http";
import { currentCustomer } from "@/lib/auth/session";
import { reply } from "@/lib/ai/assistant";
import { allow } from "@/lib/ratelimit";
import { randomToken } from "@/lib/crypto";
import { IntegrationNotConfigured } from "@/lib/secrets";
import { SpendBlocked } from "@/lib/spend";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  if (!(await allow(`chat:${clientIp(req)}`, 15, 60))) return json({ reply: "Слишком много сообщений. Подождите минуту, пожалуйста." }, 429);
  const b = await req.json().catch(() => ({}));
  const message = typeof b.message === "string" ? b.message.trim().slice(0, 2000) : "";
  if (!message) return json({ error: "empty" }, 400);
  const jar = await cookies();
  let cid = jar.get("chat_id")?.value;
  if (!cid) {
    cid = randomToken(16);
    jar.set("chat_id", cid, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 30 * 86400, secure: process.env.NODE_ENV === "production" });
  }
  const me = await currentCustomer();
  const lang = b.lang === "uz" || b.lang === "en" ? b.lang : "ru";
  try {
    return json({ reply: await reply({ channel: "web", externalId: cid, customerId: me?.id ?? null, lang }, message) });
  } catch (e) {
    if (e instanceof IntegrationNotConfigured || e instanceof SpendBlocked) return json({ reply: "Онлайн-консультант временно недоступен. Вы можете оформить заказ на странице «Создать фотосессию»." });
    return errorResponse(e);
  }
}
