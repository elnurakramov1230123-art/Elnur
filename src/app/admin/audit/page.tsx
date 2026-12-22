import AdminShell from "@/components/admin/Shell";
import { q } from "@/lib/db";

export const dynamic = "force-dynamic";
export default async function Audit() {
  const rows = await q(`SELECT * FROM audit_log ORDER BY id DESC LIMIT 300`);
  const tasks = await q(`SELECT * FROM director_tasks ORDER BY created_at DESC LIMIT 30`);
  return (
    <AdminShell>
      <h1 style={{ fontSize: "2.4rem" }}>Журнал агентов</h1>
      <h2 style={{ fontSize: "1.5rem" }}>Задачи ИИ-директора</h2>
      <table><tbody>{tasks.map((t: any) => <tr key={t.id}><td>{t.status}</td><td>{t.title}</td><td className="small">{new Date(t.created_at).toLocaleString("ru-RU")}</td></tr>)}</tbody></table>
      <h2 style={{ fontSize: "1.5rem", marginTop: 30 }}>Последние действия (только добавление, без изменения)</h2>
      <table><thead><tr><th>Время</th><th>Кто</th><th>Действие</th><th>Объект</th><th>Детали</th></tr></thead>
        <tbody>{rows.map((r: any) => <tr key={r.id}><td className="small">{new Date(r.created_at).toLocaleString("ru-RU")}</td><td className="small">{r.actor}</td><td>{r.action}</td><td className="small">{r.target}</td><td className="small" style={{ maxWidth: 380, wordBreak: "break-word" }}>{JSON.stringify(r.details)}</td></tr>)}</tbody>
      </table>
    </AdminShell>
  );
}
