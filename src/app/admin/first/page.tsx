"use client";
import { useState } from "react";
import { adminPost } from "@/components/admin/Action";

// One-time creation of the owner account on a fresh server.
export default function FirstAdmin() {
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (f.password !== f.password2) return setErr("Пароли не совпадают");
    try {
      await adminPost("bootstrap", { token: f.token, email: f.email, password: f.password });
      setDone(true);
    } catch (x: any) {
      const m = String(x?.message ?? "");
      setErr(m.includes("already") ? "Владелец уже создан — войдите на странице входа." : m.includes("weak") ? "Нужен корректный email и пароль от 12 символов." : "Неверный код доступа.");
    }
  }
  return (
    <main className="page"><div className="container" style={{ maxWidth: 520 }}>
      <div className="logo"><b>NUR</b> Admin</div>
      <h1 style={{ fontSize: "2.2rem", marginTop: 20 }}>Первый вход владельца</h1>
      {done ? (
        <p className="notice">Готово. Теперь <a href="/admin/login">войдите</a> и включите двухфакторную защиту.</p>
      ) : (
        <form className="form" onSubmit={submit}>
          <p className="muted small">Код доступа — значение ADMIN_BOOTSTRAP_TOKEN в настройках сервера (Render → ваш сервис → Environment). Страница работает один раз.</p>
          <label>Код доступа<input name="token" required autoComplete="off" /></label>
          <label>Ваш email<input name="email" type="email" required autoComplete="username" /></label>
          <label>Придумайте пароль (от 12 символов)<input name="password" type="password" minLength={12} required autoComplete="new-password" /></label>
          <label>Повторите пароль<input name="password2" type="password" minLength={12} required autoComplete="new-password" /></label>
          <button className="btn">Создать владельца</button>
        </form>
      )}
      {err && <p className="alert">{err}</p>}
    </div></main>
  );
}
