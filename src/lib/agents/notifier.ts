import { one, q } from "../db";
import { getSecret } from "../secrets";
import { sendMessage, sendPhotos, sendFileWithButtons } from "../telegram/api";
import { readOrderFile } from "../storage";
import { resultFiles } from "../imagegen/pipeline";
import { checkoutUrl } from "../payments/payme";
import { config } from "../config";

async function igTemplate(): Promise<string> {
  // Prices come from the tariffs table, so the reply follows any price change.
  const { listTariffs } = await import("../catalog");
  const list = (await listTariffs()).map((t) => `${t.name} ${Number(t.price_uzs).toLocaleString("ru-RU")}`).join(", ");
  return (
    "Здравствуйте! 🤍 Это NUR Beauty AI: AI-фотосессии и примерка образов.\n" +
    `Тарифы (сум): ${list}.\n` +
    "Заказ и оплата в нашем Telegram-боте: https://t.me/nur_beauty_ai_uz_bot\n" +
    "Salom! Buyurtma Telegram-botda: https://t.me/nur_beauty_ai_uz_bot"
  );
}

async function instagram(kind: string, data: any) {
  const { graph } = await import("../meta/graph");
  const { reply } = await import("../ai/assistant");
  if (kind === "ig_message") {
    const cust = await one<{ id: string; lang: "ru" | "uz" | "en" }>(
      `INSERT INTO customers(instagram_user_id) VALUES ($1) ON CONFLICT (instagram_user_id) DO UPDATE SET instagram_user_id=EXCLUDED.instagram_user_id RETURNING id, lang`,
      [String(data.from)],
    );
    let text: string;
    try {
      text = await reply({ channel: "instagram", externalId: String(data.from), customerId: cust!.id, lang: cust!.lang }, data.text);
    } catch (e) {
      const { IntegrationNotConfigured } = await import("../secrets");
      const { SpendBlocked } = await import("../spend");
      if (!(e instanceof IntegrationNotConfigured) && !(e instanceof SpendBlocked)) throw e;
      // No AI yet (no Claude key or AI spend blocked): answer with a fixed template.
      text = await igTemplate();
    }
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
  if (kind === "card_receipt") return cardReceiptToOwner(data.paymentId);
  if (kind === "owner_review") return resultsToOwner(data.orderId);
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
  } else if (kind === "card_rejected") {
    await sendMessage(chat, `Мы не нашли перевод по заказу №${o.number}. Проверьте, что сумма и карта указаны верно, и пришлите чек ещё раз. Если деньги списались — напишите нам, разберёмся.`);
  } else if (kind === "payment_reminder" && o.status === "awaiting_payment") {
    const full = await one(`SELECT id, amount_tiyin FROM orders WHERE id=$1`, [o.id]);
    const url = await checkoutUrl(full!, o.lang);
    if (url) await sendMessage(chat, `Напоминаем: заказ №${o.number} ждёт оплаты. Если передумали — ничего делать не нужно, фото удалятся автоматически.`, { reply_markup: { inline_keyboard: [[{ text: "Оплатить через Payme", url }]] } });
  }
}

/** Without automatic QA the owner sees the photos first and decides: send to the client or redo. */
async function resultsToOwner(orderId: string) {
  const owner = await getSecret("telegram_owner_chat_id");
  const o = await one<{ id: string; number: string }>(`SELECT id, number FROM orders WHERE id=$1`, [orderId]);
  if (!owner || !o) return;
  const photos = [];
  for (const f of await resultFiles(o)) {
    const r = await readOrderFile(o.id, f.id);
    if (r) photos.push(r);
  }
  await sendPhotos(owner, photos, `Заказ №${o.number}: проверьте фото`);
  await sendMessage(owner, `Заказ №${o.number}: отправить эти фото клиенту?`, {
    reply_markup: { inline_keyboard: [[{ text: "✅ Отправить клиенту", callback_data: `qaok:${o.id}` }, { text: "🔁 Переделать", callback_data: `qano:${o.id}` }]] },
  });
}

/** Receipt goes to the owner with Confirm/Reject. Without an owner chat it waits in the admin panel. */
async function cardReceiptToOwner(paymentId: string) {
  const p = await one<{ id: string; order_id: string; amount_tiyin: string; receipt_file_id: string; number: string; channel: string; created_at: Date }>(
    `SELECT cp.*, o.number FROM card_payments cp JOIN orders o ON o.id=cp.order_id WHERE cp.id=$1 AND cp.status='pending'`,
    [paymentId],
  );
  if (!p) return;
  const chat = await getSecret("telegram_owner_chat_id");
  if (!chat) return;
  const file = await readOrderFile(p.order_id, p.receipt_file_id);
  if (!file) return;
  const amount = new Intl.NumberFormat("ru-RU").format(Number(p.amount_tiyin) / 100);
  await sendFileWithButtons(
    chat,
    file,
    `💳 Чек по заказу №${p.number}\nОжидаемая сумма: ${amount} сум\n\nПроверьте поступление в вашем банке. Подтверждайте только если деньги пришли: чек можно подделать.`,
    [[{ text: "✅ Деньги пришли", callback_data: `cardok:${p.id}` }, { text: "❌ Не пришли", callback_data: `cardno:${p.id}` }]],
  );
  await q(`UPDATE card_payments SET owner_alerted=true WHERE id=$1`, [p.id]);
}
