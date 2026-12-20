import { one, q } from "../db";
import { getSecret } from "../secrets";
import { sendMessage, sendPhotos } from "../telegram/api";
import { readOrderFile } from "../storage";
import { resultFiles } from "../imagegen/pipeline";
import { checkoutUrl } from "../payments/payme";
import { config } from "../config";

export async function notify(kind: string, data: any) {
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
  } else if (kind === "order_delayed") {
    await sendMessage(chat, `Заказ №${o.number}: часть фото не прошла нашу проверку качества, мы перегенерируем их. Если не получится — вернём деньги за заказ.`);
  } else if (kind === "payment_reminder" && o.status === "awaiting_payment") {
    const full = await one(`SELECT id, amount_tiyin FROM orders WHERE id=$1`, [o.id]);
    const url = await checkoutUrl(full!, o.lang);
    if (url) await sendMessage(chat, `Напоминаем: заказ №${o.number} ждёт оплаты. Если передумали — ничего делать не нужно, фото удалятся автоматически.`, { reply_markup: { inline_keyboard: [[{ text: "Оплатить через Payme", url }]] } });
  }
}
