import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/session";
import LogoutButton from "../LogoutButton";
import { isKilled } from "@/lib/settings";

export default async function AdminShell({ children }: { children: React.ReactNode }) {
  const actor = await requireAdmin();
  if (!actor) redirect("/admin/login");
  const killed = await isKilled();
  return (
    <div className="admin">
      <aside>
        <div className="logo" style={{ color: "#fff", marginBottom: 24 }}><b>NUR</b> Admin</div>
        <Link href="/admin">Дашборд</Link>
        <Link href="/admin/setup">Мастер подключения</Link>
        <Link href="/admin/orders">Заказы и обращения</Link>
        <Link href="/admin/content">Instagram</Link>
        <Link href="/admin/ads">Реклама</Link>
        <Link href="/admin/audit">Журнал агентов</Link>
        <div style={{ marginTop: 30 }} className="small">{actor.replace("admin:", "")}</div>
        <div style={{ marginTop: 10 }}><LogoutButton admin /></div>
      </aside>
      <main>
        {killed && <p className="alert">⛔ Экстренная остановка включена: реклама на паузе, генерация остановлена, расходы заблокированы.</p>}
        {children}
      </main>
    </div>
  );
}
