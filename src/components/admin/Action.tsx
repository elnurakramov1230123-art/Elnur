"use client";
import { useState } from "react";

export async function adminPost(action: string, body: object | FormData) {
  const isForm = body instanceof FormData;
  const r = await fetch(`/api/admin/${action}`, { method: "POST", headers: isForm ? undefined : { "Content-Type": "application/json" }, body: isForm ? body : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.reason ?? j.error ?? `HTTP ${r.status}`);
  return j;
}

export function ActionButton({ action, body, label, confirmText, className = "btn sm", prompt }: { action: string; body: object; label: string; confirmText?: string; className?: string; prompt?: { key: string; text: string } }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
      <button
        className={className}
        disabled={busy}
        onClick={async () => {
          if (confirmText && !confirm(confirmText)) return;
          let extra = {};
          if (prompt) {
            const v = window.prompt(prompt.text);
            if (v === null) return;
            extra = { [prompt.key]: v };
          }
          setBusy(true);
          try {
            const j = await adminPost(action, { ...body, ...extra });
            setMsg(j.detail ?? "✓");
            if (!j.detail) setTimeout(() => location.reload(), 600);
          } catch (e: any) {
            setMsg("✗ " + e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </button>
      {msg && <span className="small">{msg}</span>}
    </span>
  );
}

export function AdminForm({ action, children, submit = "Сохранить", multipart, reset = true }: { action: string; children: React.ReactNode; submit?: string; multipart?: boolean; reset?: boolean }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="form"
      style={{ maxWidth: 560 }}
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        setBusy(true);
        setMsg(null);
        try {
          const fd = new FormData(form);
          const j = await adminPost(action, multipart ? fd : Object.fromEntries(fd.entries()));
          setMsg(j.variants ? JSON.stringify(j.variants, null, 2) : "✓ Сохранено");
          if (reset) form.reset();
        } catch (err: any) {
          setMsg("✗ " + err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      <button className="btn sm" disabled={busy}>{submit}</button>
      {msg && <pre className={msg.startsWith("✗") ? "alert" : "notice"} style={{ whiteSpace: "pre-wrap" }}>{msg}</pre>}
    </form>
  );
}
