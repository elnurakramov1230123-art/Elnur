"use client";
import { useState } from "react";

export default function ReceiptUpload({ orderId }: { orderId: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function send(f: File) {
    setBusy(true);
    setErr(null);
    const fd = new FormData();
    fd.append("receipt", f);
    const r = await fetch(`/api/orders/${orderId}/receipt`, { method: "POST", body: fd });
    setBusy(false);
    if (r.ok) return location.reload();
    const j = await r.json().catch(() => ({}));
    setErr(j.error === "receipt_pending" ? "Чек уже на проверке." : j.error?.startsWith("upload_") ? "Нужно фото или скриншот (JPG, PNG, WebP) до 12 МБ." : "Не получилось отправить чек. Напишите консультанту.");
  }
  return (
    <div style={{ marginTop: 14 }}>
      <label className="btn gold" style={{ cursor: busy ? "wait" : "pointer" }}>
        {busy ? "Отправляем…" : "Загрузить чек"}
        <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busy} onChange={(e) => e.target.files?.[0] && send(e.target.files[0])} />
      </label>
      {err && <p className="alert">{err}</p>}
    </div>
  );
}
