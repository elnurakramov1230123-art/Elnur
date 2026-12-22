"use client";
import { useState } from "react";
export default function OrderActions({ id, status, hasFiles }: { id: string; status: string; hasFiles: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function call(path: string, confirmText: string) {
    if (!confirm(confirmText)) return;
    setBusy(true);
    const r = await fetch(`/api/orders/${id}/${path}`, { method: "POST" });
    setBusy(false);
    if (r.ok) location.reload();
    else setErr("Не получилось. Напишите консультанту.");
  }
  async function pay() {
    setBusy(true);
    const r = await fetch(`/api/orders/${id}/checkout`, { method: "POST" });
    const j = await r.json();
    if (j.url) location.href = j.url;
    else { setBusy(false); setErr("Оплата сейчас недоступна."); }
  }
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 20 }}>
      {status === "awaiting_payment" && <button className="btn gold" disabled={busy} onClick={pay}>Оплатить через Payme</button>}
      {["draft", "awaiting_payment"].includes(status) && <button className="btn ghost" disabled={busy} onClick={() => call("cancel", "Отменить заказ и удалить фото?")}>Отменить заказ</button>}
      {hasFiles && !["paid", "generating"].includes(status) && <button className="btn ghost" disabled={busy} onClick={() => call("delete-photos", "Удалить все фото этого заказа безвозвратно?")}>Удалить мои фото</button>}
      {err && <span className="alert">{err}</span>}
    </div>
  );
}
