"use client";
import { useState } from "react";
import { adminPost } from "@/components/admin/Action";

// Set a new admin password from a one-time link the bot sent to the owner's Telegram.
export default function ResetPassword() {
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    if (f.password !== f.password2) return setErr("Пароли не совпадают");
    const token = new URLSearchParams(window.location.search).get("t") ?? "";
    try {
      const r: any = await adminPost("reset-password", { token, password: f.password });
      setEmail(r?.email ?? "");
    } catch (x: any) {
      const m = String(x?.message ?? "");
      setErr(m.includes("weak") ? "Пароль должен быть от 12 символов." : "Ссылка недействительна или устарела. Напишите боту /admin ещё раз.");
    }
  }
  return (
    <main className="page"><div className="container" style={{ maxWidth: 520 }}>
      <div className="logo"><b>NUR</b> Admin</div>
      <h1 style={{ fontSize: "2.2rem", marginTop: 20 }}>Новый пароль</h1>
      {email !== null ? (
        <p className="notice">Пароль изменён. Ваш логин: <b>{email}</b>. <a href="/admin/login">Войти</a></p>
      ) : (
        <form className="form" onSubmit={submit}>
          <label>Новый пароль (от 12 символов)<input name="password" type="password" minLength={12} required autoComplete="new-password" /></label>
          <label>Повторите пароль<input name="password2" type="password" minLength={12} required autoComplete="new-password" /></label>
          <button className="btn">Сохранить пароль</button>
        </form>
      )}
      {err && <p className="alert">{err}</p>}
    </div></main>
  );
}
