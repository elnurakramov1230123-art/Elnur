import { one, q } from "../db";
import { sendMessage, downloadFile } from "./api";
import { reply } from "../ai/assistant";
import { saveOrderFile, deleteOrderFiles, deleteOneFile, UploadError } from "../storage";
import { recordConsent, markReadyForPayment, sourceCount, CONSENT_TEXT, Order } from "../orders";
import { checkoutUrl } from "../payments/payme";
import { checkSourcePhoto } from "../ai/vision";
import { allow } from "../ratelimit";
import { listTariffs, formatUzs, getTariff, listStyles } from "../catalog";
import { createOrder } from "../orders";
import { IntegrationNotConfigured } from "../secrets";
import { SpendBlocked } from "../spend";
import { getSecret } from "../secrets";
import { cardDetails, cardInstructions, submitReceipt, decideCardPayment, pendingFor, CardError } from "../payments/card";

type Lang = "ru" | "uz" | "en";
const T = {
  hello: {
    ru: "Здравствуйте! Я виртуальный консультант NUR Beauty AI 🤍\nСоздаю профессиональные ИИ-фотосессии и примерку причёсок, цвета волос и макияжа по вашим фото.\nНапишите, что хотите, или выберите в меню.",
    uz: "Assalomu alaykum! Men NUR Beauty AI virtual maslahatchisiman 🤍\nSuratlaringiz asosida professional AI-fotosessiya va soch, rang, makiyaj sinovini yarataman.\nNima xohlayotganingizni yozing yoki menyudan tanlang.",
    en: "Hello! I'm the NUR Beauty AI virtual assistant 🤍\nI create professional AI photoshoots and hair, colour and makeup try-ons from your photos.\nTell me what you'd like or pick from the menu.",
  },
  consent: { ru: "Перед обработкой фото нужно ваше согласие:", uz: "Suratlarni qayta ishlashdan oldin roziligingiz kerak:", en: "Before processing we need your consent:" },
  photoSaved: { ru: "Фото получено ✅ Можно отправить ещё (до 5) или перейти к оплате.", uz: "Surat qabul qilindi ✅ Yana yuborishingiz (5 tagacha) yoki to'lovga o'tishingiz mumkin.", en: "Photo received ✅ Send more (up to 5) or continue to payment." },
  noOrder: { ru: "Сначала выберите тариф: нажмите «💎 Тарифы».", uz: "Avval tarifni tanlang: «💎 Tariflar» tugmasini bosing.", en: "Please choose a tariff first: tap «💎 Prices»." },
  pickStyles: { ru: "Выберите образы (нажмите, чтобы отметить), затем «Готово»:", uz: "Obrazlarni tanlang, so'ng «Tayyor»:", en: "Pick your looks, then «Done»:" },
  sendPhotos: { ru: "Отлично! Теперь пришлите 1–3 своих фото: лицо хорошо видно, без фильтров, вы одна в кадре.", uz: "Ajoyib! Endi 1–3 ta suratingizni yuboring: yuz aniq ko'rinsin, filtrsiz.", en: "Great! Now send 1–3 photos of yourself: face clearly visible, no filters." },
  noAi: { ru: "Чтобы оформить заказ, нажмите «💎 Тарифы» и выберите тариф. Дальше я подскажу каждый шаг.", uz: "Buyurtma uchun «💎 Tariflar» tugmasini bosing.", en: "To order, tap «💎 Prices» and choose a tariff." },
  pay: { ru: "Оплатить через Payme", uz: "Payme orqali to'lash", en: "Pay with Payme" },
  payText: { ru: "Заказ готов к оплате. Сумма: ", uz: "Buyurtma to'lovga tayyor. Summa: ", en: "Ready for payment. Amount: " },
  slow: { ru: "Слишком много сообщений, подождите минуту 🙏", uz: "Juda ko'p xabar, bir daqiqa kuting 🙏", en: "Too many messages, please wait a minute 🙏" },
  down: { ru: "Сервис настраивается, попробуйте позже.", uz: "Xizmat sozlanmoqda, keyinroq urinib ko'ring.", en: "The service is being set up, please try later." },
  badPhoto: { ru: "Это фото не подойдёт: ", uz: "Bu surat mos emas: ", en: "This photo won't work: " },
};
const tr = (k: keyof typeof T, l: Lang) => T[k][l];

function langOf(code?: string): Lang {
  if (code?.startsWith("uz")) return "uz";
  if (code?.startsWith("en")) return "en";
  return "ru";
}

async function customerFor(chatId: number, from: any) {
  const c = await one<{ id: string; lang: Lang }>(
    `INSERT INTO customers(telegram_chat_id, name, lang) VALUES ($1,$2,$3)
     ON CONFLICT (telegram_chat_id) DO UPDATE SET name=COALESCE(customers.name, EXCLUDED.name) RETURNING id, lang`,
    [chatId, [from?.first_name, from?.last_name].filter(Boolean).join(" ") || null, langOf(from?.language_code)],
  );
  return c!;
}

async function openOrder(customerId: string) {
  return one<Order>(`SELECT * FROM orders WHERE customer_id=$1 AND channel='telegram' AND status IN ('draft','awaiting_payment') ORDER BY created_at DESC LIMIT 1`, [customerId]);
}

const menu = (l: Lang) => ({
  reply_markup: {
    inline_keyboard: [
      [{ text: l === "uz" ? "💎 Tariflar" : l === "en" ? "💎 Prices" : "💎 Тарифы", callback_data: "tariffs" }],
      [{ text: l === "uz" ? "📦 Buyurtmalarim" : l === "en" ? "📦 My orders" : "📦 Мои заказы", callback_data: "orders" }],
    ],
  },
});

async function askConsent(chatId: number, order: Order, l: Lang) {
  await sendMessage(chatId, `${tr("consent", l)}\n\n${CONSENT_TEXT}`, {
    reply_markup: {
      inline_keyboard: [
        [{ text: "✅ Согласна / Roziman", callback_data: `consent:${order.id}:0` }],
        [{ text: "✅ + разрешаю показать результат в рекламе", callback_data: `consent:${order.id}:1` }],
      ],
    },
  });
}

async function offerPayment(chatId: number, order: Order, l: Lang) {
  const ready = order.status === "awaiting_payment" ? order : await markReadyForPayment(order.id, order.customer_id);
  if (await pendingFor(ready.id)) return sendMessage(chatId, "Ваш чек уже на проверке, скоро ответим 🙏");
  const url = await checkoutUrl(ready, l);
  const card = await cardDetails();
  if (!url && !card) return sendMessage(chatId, tr("down", l));
  await q(`INSERT INTO funnel_events(customer_id, order_id, step, channel) VALUES ($1,$2,'invoice',$3)`, [order.customer_id, order.id, "telegram"]);
  const head = `${tr("payText", l)}${formatUzs(Number(ready.amount_tiyin) / 100)} (№${ready.number})`;
  if (card) await sendMessage(chatId, `${head}\n\n${cardInstructions(card, ready.amount_tiyin, ready.number)}`);
  if (url) return sendMessage(chatId, card ? "Или оплатите онлайн через Payme:" : head, { reply_markup: { inline_keyboard: [[{ text: tr("pay", l), url }]] } });
}

async function takeReceipt(chatId: number, order: Order, fileId: string, l: Lang) {
  try {
    const data = await downloadFile(fileId);
    await submitReceipt(order.id, order.customer_id, data, "telegram");
    return sendMessage(chatId, "Чек получен ✅ Проверяем поступление оплаты — обычно это занимает до 30 минут днём. Как только подтвердим, начнём создавать фото и напишем вам.");
  } catch (e) {
    if (e instanceof CardError) {
      if (e.code === "receipt_pending") return sendMessage(chatId, "Ваш чек уже на проверке, скоро ответим 🙏");
      if (e.code === "too_many_receipts") return sendMessage(chatId, "Слишком много чеков по этому заказу. Напишите нам, разберёмся вручную.");
      if (e.code === "not_configured") return offerPayment(chatId, order, l);
    }
    throw e;
  }
}

async function sendStylePicker(chatId: number, orderId: string, l: Lang, editId: number | null) {
  const o = (await one<Order>(`SELECT * FROM orders WHERE id=$1`, [orderId]))!;
  const t = (await getTariff(o.tariff_code))!;
  const styles = await listStyles(t.kind);
  const title = (x: { title_ru: string; title_uz: string; title_en: string }) => (l === "uz" ? x.title_uz : l === "en" ? x.title_en : x.title_ru);
  const kb = {
    inline_keyboard: [
      ...styles.map((x) => [{ text: `${o.style_codes.includes(x.code) ? "✅ " : ""}${title(x)}`, callback_data: `st:${o.id}:${x.code}` }]),
      [{ text: `${l === "uz" ? "Tayyor" : l === "en" ? "Done" : "Готово"} (${o.style_codes.length}/${t.styles})`, callback_data: `sd:${o.id}` }],
    ],
  };
  const text = `${t.name}: ${tr("pickStyles", l)}`;
  if (editId) {
    const { tg } = await import("./api");
    return tg("editMessageReplyMarkup", { chat_id: chatId, message_id: editId, reply_markup: kb }).catch(() => {});
  }
  return sendMessage(chatId, text, { reply_markup: kb });
}

export async function handleUpdate(u: any) {
  if (u.callback_query) return handleCallback(u.callback_query);
  const msg = u.message;
  if (!msg?.chat || msg.chat.type !== "private") return;
  const chatId: number = msg.chat.id;
  const cust = await customerFor(chatId, msg.from);
  const l = cust.lang;
  if (!(await allow(`tg:${chatId}`, 20, 60))) return sendMessage(chatId, tr("slow", l));

  try {
    if (msg.text === "/start" || msg.text?.startsWith("/start ")) {
      await q(`INSERT INTO funnel_events(customer_id, step, channel, utm) VALUES ($1,'visit','telegram',$2)`, [cust.id, JSON.stringify({ start: msg.text.slice(7) || null })]);
      return sendMessage(chatId, tr("hello", l), menu(l));
    }
    if (msg.text === "/admin" || msg.text === "/login") {
      const owner = await getSecret("telegram_owner_chat_id");
      if (owner && String(chatId) === owner && String(msg.from?.id) === owner) {
        const { issueAdminResetLinks } = await import("../auth/session");
        const { config } = await import("../config");
        const links = await issueAdminResetLinks();
        if (!links.length) return sendMessage(chatId, `Владелец ещё не создан: ${config().APP_URL}/admin/first`);
        const lines = links.map((x) => `Логин: ${x.email}\nНовый пароль: ${config().APP_URL}/admin/reset?t=${x.token}`);
        return sendMessage(chatId, `Вход в админку: ${config().APP_URL}/admin/login\n\n${lines.join("\n\n")}\n\nСсылка одноразовая, действует 15 минут. Нужна, только если забыли пароль. Код из приложения-аутентификатора остаётся прежним.`);
      }
    }
    if (msg.text === "/delete_my_photos") {
      const orders = await q<{ id: string }>(`SELECT id FROM orders WHERE customer_id=$1`, [cust.id]);
      for (const o of orders) await deleteOrderFiles(o.id, "all", `customer:${cust.id}`);
      return sendMessage(chatId, "Все ваши фото удалены ✅");
    }
    const photo = msg.photo?.length ? msg.photo[msg.photo.length - 1] : msg.document?.mime_type?.startsWith("image/") ? msg.document : null;
    if (photo) {
      const order = await openOrder(cust.id);
      if (!order) return sendMessage(chatId, tr("noOrder", l));
      if (order.status === "awaiting_payment" && (await cardDetails())) return takeReceipt(chatId, order, photo.file_id, l);
      if (order.status !== "draft") return offerPayment(chatId, order, l);
      if ((await sourceCount(order.id)) >= 5) return sendMessage(chatId, "Достаточно фото 👍");
      const data = await downloadFile(photo.file_id);
      const saved = await saveOrderFile(order.id, "source", data);
      try {
        const check = await checkSourcePhoto(order.id, data, saved.mime);
        if (!check.usable || !check.single_adult_face_visible || check.issues.includes("looks_underage")) {
          await deleteOneFile(order.id, saved.id, "agent:photo-check");
          return sendMessage(chatId, tr("badPhoto", l) + (check.advice_ru || check.issues.join(", ")));
        }
      } catch (e) {
        if (!(e instanceof IntegrationNotConfigured) && !(e instanceof SpendBlocked)) throw e;
        // Without Claude/budget the check is skipped; output QA still runs before delivery.
      }
      if (!order.consent_at) return askConsent(chatId, order, l);
      return sendMessage(chatId, tr("photoSaved", l), { reply_markup: { inline_keyboard: [[{ text: "💳 " + tr("pay", l), callback_data: `pay:${order.id}` }]] } });
    }
    if (msg.text) {
      if (await getSecret("anthropic_api_key")) await sendMessage(chatId, "…").catch(() => {});
      let text: string;
      try {
        text = await reply({ channel: "telegram", externalId: String(chatId), customerId: cust.id, lang: l }, msg.text);
      } catch (e) {
        if (!(e instanceof IntegrationNotConfigured) && !(e instanceof SpendBlocked)) throw e;
        return sendMessage(chatId, tr("noAi", l), menu(l));
      }
      return sendMessage(chatId, text);
    }
  } catch (e) {
    if (e instanceof IntegrationNotConfigured || e instanceof SpendBlocked) return sendMessage(chatId, tr("down", l));
    if (e instanceof UploadError) return sendMessage(chatId, "Нужен JPG/PNG/WebP до 12 МБ.");
    throw e;
  }
}

async function handleCallback(cb: any) {
  const chatId: number = cb.message?.chat?.id;
  if (!chatId) return;
  const data0: string = cb.data ?? "";
  if (data0.startsWith("cardok:") || data0.startsWith("cardno:")) return ownerCardDecision(cb, chatId, data0);
  if (data0.startsWith("qaok:") || data0.startsWith("qano:")) return ownerReviewDecision(cb, chatId, data0);
  const cust = await customerFor(chatId, cb.from);
  const l = cust.lang;
  const data: string = cb.data ?? "";
  if (data === "tariffs") {
    const ts = await listTariffs();
    await sendMessage(chatId, ts.map((t) => `• ${t.name} — ${formatUzs(t.price_uzs)}: ${t.photos} фото, образов: ${t.styles}`).join("\n") + "\n\nВыберите тариф:", {
      reply_markup: { inline_keyboard: ts.map((t) => [{ text: `${t.name} — ${formatUzs(t.price_uzs)}`, callback_data: `tf:${t.code}` }]) },
    });
  } else if (data.startsWith("tf:")) {
    const t = await getTariff(data.slice(3));
    if (t) {
      const o = await createOrder({ customerId: cust.id, tariffCode: t.code, styleCodes: [], channel: "telegram" });
      await q(`UPDATE orders SET style_codes='{}' WHERE id=$1`, [o.id]);
      await sendStylePicker(chatId, o.id, l, null);
    }
  } else if (data.startsWith("st:") || data.startsWith("sd:")) {
    const [kind, orderId, code] = data.split(":");
    const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 AND customer_id=$2 AND status='draft'`, [orderId, cust.id]);
    if (o) {
      const t = (await getTariff(o.tariff_code))!;
      const valid = (await listStyles(t.kind)).map((x) => x.code);
      let chosen = o.style_codes.filter((c) => valid.includes(c));
      if (kind === "st" && valid.includes(code)) {
        chosen = chosen.includes(code) ? chosen.filter((c) => c !== code) : chosen.length < t.styles ? [...chosen, code] : chosen;
        await q(`UPDATE orders SET style_codes=$2 WHERE id=$1`, [o.id, chosen]);
        await sendStylePicker(chatId, o.id, l, cb.message?.message_id ?? null);
      } else if (kind === "sd") {
        if (!chosen.length) await q(`UPDATE orders SET style_codes=$2 WHERE id=$1`, [o.id, [valid[0]]]);
        await sendMessage(chatId, tr("sendPhotos", l));
      }
    }
  } else if (data === "orders") {
    const rows = await q(`SELECT number, tariff_code, status FROM orders WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 5`, [cust.id]);
    await sendMessage(chatId, rows.length ? rows.map((r) => `№${r.number} ${r.tariff_code}: ${r.status}`).join("\n") : "Заказов пока нет.");
  } else if (data.startsWith("consent:")) {
    const [, orderId, mk] = data.split(":");
    const o = await recordConsent(orderId, cust.id, mk === "1");
    await offerPayment(chatId, o, l);
  } else if (data.startsWith("pay:")) {
    const o = await one<Order>(`SELECT * FROM orders WHERE id=$1 AND customer_id=$2`, [data.slice(4), cust.id]);
    if (o) await offerPayment(chatId, o, l);
  }
  await import("./api").then((m) => m.tg("answerCallbackQuery", { callback_query_id: cb.id })).catch(() => {});
}

/** Only the owner's own chat may confirm a transfer; anyone else is ignored. */
async function ownerReviewDecision(cb: any, chatId: number, data: string) {
  const { tg, clearButtons } = await import("./api");
  const owner = await getSecret("telegram_owner_chat_id");
  if (!owner || String(chatId) !== owner || String(cb.from?.id) !== owner) {
    await tg("answerCallbackQuery", { callback_query_id: cb.id, text: "Нет доступа" }).catch(() => {});
    return;
  }
  const [kind, id] = data.split(":");
  const { tx: dbTx } = await import("../db");
  const { transition } = await import("../orders");
  const { enqueueNotify, enqueueGeneration } = await import("../queue");
  const { audit } = await import("../audit");
  const o = await one<{ status: string }>(`SELECT status FROM orders WHERE id=$1`, [id]);
  let note: string;
  if (!o || o.status !== "qa_failed") note = "Этот заказ уже обработан.";
  else if (kind === "qaok") {
    await dbTx((c) => transition(c, id, "delivered", `owner:telegram:${chatId}`, { review: "approved" }));
    await enqueueNotify("order_ready", { orderId: id }, `ready-${id}-owner`);
    await audit(`owner:telegram:${chatId}`, "order.review_approved", id);
    note = "✅ Фото отправлены клиенту.";
  } else {
    await q(`UPDATE order_files SET deleted_at=now() WHERE order_id=$1 AND role='result' AND deleted_at IS NULL`, [id]);
    await enqueueGeneration(id, `owner-redo-${Date.now()}`);
    await audit(`owner:telegram:${chatId}`, "order.review_redo", id);
    note = "🔁 Делаем фото заново, пришлю на проверку.";
  }
  await tg("answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {});
  if (cb.message?.message_id) await clearButtons(chatId, cb.message.message_id, note);
}

async function ownerCardDecision(cb: any, chatId: number, data: string) {
  const { tg, clearButtons } = await import("./api");
  const owner = await getSecret("telegram_owner_chat_id");
  if (!owner || String(chatId) !== owner || String(cb.from?.id) !== owner) {
    await tg("answerCallbackQuery", { callback_query_id: cb.id, text: "Нет доступа" }).catch(() => {});
    return;
  }
  const [kind, id] = data.split(":");
  const p = await decideCardPayment(id, kind === "cardok" ? "confirm" : "reject", `owner:telegram:${chatId}`);
  const note =
    p.status === "confirmed" ? "✅ Оплата подтверждена, генерация запущена."
    : p.status === "rejected" ? "❌ Отклонено, клиенту отправлена просьба проверить перевод."
    : "⚠️ Заказ уже был оплачен другим способом или отменён — верните этот перевод клиенту.";
  await tg("answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {});
  if (cb.message?.message_id) await clearButtons(chatId, cb.message.message_id, note);
}
