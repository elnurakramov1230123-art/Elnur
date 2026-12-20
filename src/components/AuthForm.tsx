"use client";
import { useState } from "react";

export default function AuthForm({ onDone, initialMode = "register" }: { onDone?: () => void; initialMode?: "login" | "register" }) {
  const [mode, setMode] = useState(initialMode);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const body = Object.fromEntries(new FormData(e.currentTarget));
    const r = await fetch(`/api/auth/${mode}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) {
      setErr({ email_taken: "Этот email уже зарегистрирован — войдите.", password_too_short: "Пароль — минимум 8 символов.", invalid: "Неверный email или пароль.", rate_limited: "Слишком много попыток, подождите." }[j.error as string] ?? "Ошибка, попробуйте ещё раз.");
      return;
    }
    if (onDone) onDone();
    else location.href = "/account";
  }
  return (
    <form className="form" onSubmit={submit}>
      {mode === "register" && <label>Имя<input name="name" autoComplete="given-name" /></label>}
      <label>Email<input name="email" type="email" required autoComplete="email" /></label>
      <label>Пароль<input name="password" type="password" required minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} /></label>
      {mode === "register" && <label className="check"><input type="checkbox" name="adult" required /> Мне исполнилось 18 лет</label>}
      {err && <div className="alert">{err}</div>}
      <button className="btn" disabled={busy}>{mode === "login" ? "Войти" : "Зарегистрироваться"}</button>
      <button type="button" className="btn ghost sm" onClick={() => setMode(mode === "login" ? "register" : "login")}>{mode === "login" ? "Нет аккаунта? Регистрация" : "Уже есть аккаунт? Войти"}</button>
    </form>
  );
}
