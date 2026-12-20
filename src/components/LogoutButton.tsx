"use client";
export default function LogoutButton({ admin }: { admin?: boolean }) {
  return <button className="btn ghost sm" onClick={async () => { await fetch(admin ? "/api/admin/logout" : "/api/auth/logout", { method: "POST" }); location.href = admin ? "/admin/login" : "/"; }}>Выйти</button>;
}
