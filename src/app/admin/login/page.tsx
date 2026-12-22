"use client";
import { useState } from "react";
import { adminPost } from "@/components/admin/Action";

export default function AdminLogin() {
  const [stage, setStage] = useState<"password" | "enroll" | "code">("password");
  const [enroll, setEnroll] = useState<{ secret: string; url: string; qr?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await adminPost("login", Object.fromEntries(new FormData(e.currentTarget)));
      if (r.totpEnabled) setStage("code");
      else {
        setEnroll(await adminPost("totp-enroll", {}));
        setStage("enroll");
      }
    } catch {
      setErr("Неверный email или пароль");
    }
  }
  async function code(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr(null);
    try {
      await adminPost("totp", Object.fromEntries(new FormData(e.currentTarget)));
      location.href = "/admin";
    } catch {
      setErr("Неверный код");
    }
  }
  return (
    <main className="page"><div className="container" style={{ maxWidth: 520 }}>
      <div className="logo"><b>NUR</b> Admin</div>
      <h1 style={{ fontSize: "2.2rem", marginTop: 20 }}>Вход владельца</h1>
      {stage === "password" && (
        <form className="form" onSubmit={login}>
          <label>Email<input name="email" type="email" required autoComplete="username" /></label>
          <label>Пароль<input name="password" type="password" required autoComplete="current-password" /></label>
          <button className="btn">Далее</button>
          <p className="small muted">Новый сервер? <a href="/admin/first">Создать учётную запись владельца</a></p>
        </form>
      )}
      {stage === "enroll" && enroll && (
        <div className="card">
          <p><b>Включите двухфакторную защиту.</b> В Google Authenticator нажмите «+» → «Сканировать QR-код»:</p>
          {enroll.qr && <div style={{ background: "#fff", padding: 8, width: 236, borderRadius: 12 }} dangerouslySetInnerHTML={{ __html: enroll.qr }} />}
          <p className="small muted">Или добавьте ключ вручную:</p>
          <p style={{ fontFamily: "monospace", fontSize: "1.1rem", wordBreak: "break-all" }}>{enroll.secret}</p>
          <p className="small muted">Или ссылка для приложения: <a href={enroll.url}>{enroll.url.slice(0, 40)}…</a></p>
          <button className="btn" onClick={() => setStage("code")}>Ключ добавлен</button>
        </div>
      )}
      {stage === "code" && (
        <form className="form" onSubmit={code}>
          <label>6-значный код из приложения<input name="code" inputMode="numeric" pattern="\d{6}" required autoComplete="one-time-code" /></label>
          <button className="btn">Войти</button>
        </form>
      )}
      {err && <p className="alert">{err}</p>}
    </div></main>
  );
}
