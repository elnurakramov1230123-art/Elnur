import { requireSecret } from "../secrets";

// Minimal Telegram Bot API client (https://core.telegram.org/bots/api).
export async function tg<T = any>(method: string, params: Record<string, unknown> | FormData): Promise<T> {
  const token = await requireSecret("telegram_bot_token");
  const isForm = params instanceof FormData;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: isForm ? undefined : { "Content-Type": "application/json" },
    body: isForm ? params : JSON.stringify(params),
  });
  const body = (await res.json()) as { ok: boolean; result: T; description?: string; parameters?: { retry_after?: number } };
  if (!body.ok) {
    const err: any = new Error(`telegram ${method}: ${body.description}`);
    err.retryAfter = body.parameters?.retry_after;
    throw err;
  }
  return body.result;
}

export async function sendMessage(chatId: number | string, text: string, extra: Record<string, unknown> = {}) {
  return tg("sendMessage", { chat_id: chatId, text, ...extra });
}

export async function sendPhotos(chatId: number | string, photos: { data: Buffer; mime: string }[], caption?: string) {
  // sendMediaGroup takes 2..10 items; send singles otherwise.
  for (let i = 0; i < photos.length; i += 10) {
    const chunk = photos.slice(i, i + 10);
    const form = new FormData();
    form.append("chat_id", String(chatId));
    if (chunk.length === 1) {
      form.append("document", new Blob([new Uint8Array(chunk[0].data)], { type: chunk[0].mime }), "nur-beauty-1.jpg");
      if (caption && i === 0) form.append("caption", caption);
      await tg("sendDocument", form);
      continue;
    }
    const media = chunk.map((p, j) => {
      form.append(`f${j}`, new Blob([new Uint8Array(p.data)], { type: p.mime }), `nur-beauty-${i + j + 1}.jpg`);
      return { type: "document", media: `attach://f${j}`, ...(i === 0 && j === chunk.length - 1 && caption ? { caption } : {}) };
    });
    form.append("media", JSON.stringify(media));
    await tg("sendMediaGroup", form);
  }
}

export async function downloadFile(fileId: string): Promise<Buffer> {
  const token = await requireSecret("telegram_bot_token");
  const f = await tg<{ file_path: string; file_size?: number }>("getFile", { file_id: fileId });
  if ((f.file_size ?? 0) > 12 * 1024 * 1024) throw new Error("file too large");
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${f.file_path}`);
  if (!res.ok) throw new Error(`download ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function setWebhook(url: string, secret: string) {
  return tg("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
}
export async function getMe() {
  return tg<{ id: number; username: string }>("getMe", {});
}

export async function sendFileWithButtons(chatId: number | string, file: { data: Buffer; mime: string }, caption: string, buttons: { text: string; callback_data: string }[][]) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  const isPhoto = file.mime === "image/jpeg" || file.mime === "image/png";
  form.append(isPhoto ? "photo" : "document", new Blob([new Uint8Array(file.data)], { type: file.mime }), "receipt");
  form.append("caption", caption.slice(0, 1000));
  form.append("reply_markup", JSON.stringify({ inline_keyboard: buttons }));
  return tg(isPhoto ? "sendPhoto" : "sendDocument", form);
}

export async function clearButtons(chatId: number | string, messageId: number, note: string) {
  await tg("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  await sendMessage(chatId, note, { reply_to_message_id: messageId }).catch(() => {});
}
