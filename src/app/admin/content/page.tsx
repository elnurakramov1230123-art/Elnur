import AdminShell from "@/components/admin/Shell";
import { AdminForm, ActionButton } from "@/components/admin/Action";
import { q } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { MAX_PER_DAY, MIN_GAP_HOURS, syncQueueFile } from "@/lib/meta/publisher";

export const dynamic = "force-dynamic";
const STATUS: Record<string, string> = { approved: "в очереди", publishing: "публикуется", published: "опубликовано", failed: "ошибка", cancelled: "отменено", draft: "черновик" };
const tashkent = (d: Date | null) => (d ? new Date(d).toLocaleString("ru-RU", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");

export default async function Content() {
  await syncQueueFile().catch(() => 0);
  const [on, rows] = await Promise.all([
    getSetting<boolean>("autopublish_instagram"),
    q(`SELECT * FROM content_posts ORDER BY CASE WHEN status IN ('approved','publishing') THEN 0 ELSE 1 END, scheduled_for DESC NULLS LAST LIMIT 100`),
  ]);
  return (
    <AdminShell>
      <h1 style={{ fontSize: "2.4rem" }}>Instagram: автопубликация</h1>
      <p className="muted small">
        Сервер сам публикует посты и Reels в назначенное время (по Ташкенту): не больше {MAX_PER_DAY} в сутки и не чаще одного раза в {MIN_GAP_HOURS} часа. При ошибке — 3 попытки, потом сообщение в Telegram. Экстренная остановка выключает и публикации.
      </p>
      <p>
        Автопубликация: <b>{on ? "включена" : "выключена"}</b>{" "}
        <ActionButton action="autopublish" body={{ on: !on }} label={on ? "Выключить" : "Включить"} className="btn ghost sm" />
      </p>
      <table>
        <thead><tr><th>Когда</th><th>Тип</th><th>Пост</th><th>Статус</th><th></th></tr></thead>
        <tbody>{rows.map((r: any) => (
          <tr key={r.id}>
            <td>{tashkent(r.published_at ?? r.scheduled_for)}</td>
            <td>{r.kind === "reel" ? "Reels" : "Фото"}</td>
            <td><b>{r.title ?? r.slug ?? ""}</b><div className="small muted" style={{ maxWidth: 420, whiteSpace: "pre-wrap" }}>{String(r.caption).slice(0, 140)}…</div>
              {r.asset_url && <a className="small" href={r.asset_url} target="_blank">файл</a>}</td>
            <td>{STATUS[r.status] ?? r.status}{r.permalink && <div><a className="small" href={r.permalink} target="_blank">открыть</a></div>}{r.error && <div className="small muted">{String(r.error).slice(0, 160)}</div>}</td>
            <td>
              {r.status === "approved" && <><ActionButton action="content-now" body={{ id: r.id }} label="Сейчас" confirmText="Опубликовать сейчас?" /> <ActionButton action="content-cancel" body={{ id: r.id }} label="Отменить" className="btn ghost sm" /></>}
              {(r.status === "failed" || r.status === "cancelled") && <ActionButton action="content-retry" body={{ id: r.id }} label="Вернуть в очередь" className="btn ghost sm" />}
            </td>
          </tr>
        ))}</tbody>
      </table>

      <div className="card" style={{ marginTop: 30 }}>
        <h3>Добавить в очередь</h3>
        <AdminForm action="content-add" submit="Добавить">
          <select name="kind"><option value="reel">Reels (видео MP4)</option><option value="post">Фото (JPG)</option></select>
          <label>Название (для себя)<input name="title" maxLength={120} /></label>
          <label>Ссылка на файл (https://… или /ig/файл.mp4)<input name="media" required /></label>
          <label>Подпись<textarea name="caption" maxLength={2200} rows={6} required /></label>
          <label>Когда (Ташкент)<input name="at" type="datetime-local" /></label>
        </AdminForm>
      </div>
    </AdminShell>
  );
}
