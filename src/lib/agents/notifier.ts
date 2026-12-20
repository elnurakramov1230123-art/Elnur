import { one, q } from "../db";
import { getSecret } from "../secrets";
import { sendMessage, sendPhotos } from "../telegram/api";
import { readOrderFile } from "../storage";
import { resultFiles } from "../imagegen/pipeline";
import { checkoutUrl } from "../payments/payme";
import { config } from "../config";

async function instagram(kind: string, data: any) {
  const { graph } = await import("../meta/graph");
  const { reply } = await import("../ai/assistant");
  if (kind === "ig_message") {
    const cust = await one<{ id: string; lang: "ru" | "uz" | "en" }>(
      `INSERT INTO customers(instagram_user_id) VALUES ($1) ON CONFLICT (instagram_user_id) DO UPDATE SET instagram_user_id=EXCLUDED.instagram_user_id RETURNING id, lang`,
      [String(data.from)],
    );
    const text = await reply({ channel: "instagram", externalId: String(data.from), customerId: cust!.id, lang: cust!.lang }, data.text);
    const pageId = await getSecret("meta_page_id");
    // Reply only inside the 24h window opened by the customer's message (Meta policy).
    await graph(`${pageId}/messages`, { method: "POST", params: { recipient: { id: data.from }, messaging_type: "RESPONSE", message: { text: text.slice(0, 1000) } } });
  } else if (kind === "ig_comment") {
    if (!/\?|цен|сколько|стоит|как|narx|qancha|price|how/i.test(String(data.text))) return; // only answer questions, no spam
    // Public comments get a short, non-salesy reply inviting to DM; no personal data in public.
    await graph(`${data.commentId}/replies`, { method: "POST", params: { message: "Спасибо! 🤍 Ответим на все вопросы в Direct или в нашем Telegram-боте." } });
  }
}

export async function notify(kind: string, data: any) {
  if (kind === "ig_message" || kind === "ig_comment") return instagram(kind, data);
  if (kind === "owner_alert" || kind === "owner_report") {
    const chat = await getSecret("telegram_owner_chat_id");
    if (chat) await sendMessage(chat, String(data.text).slice(0, 4000));
    return;
  }
  const o = await one<{ id: string; number: string; channel: string; telegram_chat_id: string | null; lang: string; status: string }>(
    `SELECT o.id, o.number, o.channel, o.status, c.telegram_chat_id, c.lang FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=$1`,
    [data.orderId],
  );
  if (!o || !o.telegram_chat_id) return; // web customers see updates in their account
  const chat = o.telegram_chat_id;
  if (kind === "order_ready") {
    const files = await resultFiles(o);
    const photos = [];
    for (const f of files) {
      const r = await readOrderFile(o.id, f.id);
      if (r) photos.push(r);
    }
    await sendPhotos(chat, photos, `Ваш заказ №${o.number} готов 🤍`);
    await sendMessage(
      chat,
      `Готово! Все фото также в личном кабинете: ${config().APP_URL}/account\nБудем благодарны за честный отзыв (1–5 ⭐) — просто ответьте на это сообщение.\nХотите примерить новую причёску или цвет волос по этим же фото? Напишите «примерка».`,
    );
    await q(`INSERT INTO funnel_events(order_id, step, channel) VALUES ($1,'delivered','telegram')`, [o.id]);
  } else if (kind === "payment_received") {
    await sendMessage(chat, `Оплата заказа №${o.number} получена ✅ Начинаем создавать фото — пришлём их сюда, обычно в течение часа.`);
  } else if (kind === "order_delayed") {
    await sendMessage(chat, `Заказ №${o.number}: часть фото не прошла нашу проверку качества, мы перегенерируем их. Если не получится — вернём деньги за заказ.`);
  } else if (kind === "payment_reminder" && o.status === "awaiting_payment") {
    const full = await one(`SELECT id, amount_tiyin FROM orders WHERE id=$1`, [o.id]);
    const url = await checkoutUrl(full!, o.lang);
    if (url) await sendMessage(chat, `Напоминаем: заказ №${o.number} ждёт оплаты. Если передумали — ничего делать не нужно, фото удалятся автоматически.`, { reply_markup: { inline_keyboard: [[{ text: "Оплатить через Payme", url }]] } });
  }
}
