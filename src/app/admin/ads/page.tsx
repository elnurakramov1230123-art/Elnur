import AdminShell from "@/components/admin/Shell";
import { AdminForm, ActionButton } from "@/components/admin/Action";
import { creatives } from "@/lib/metrics";
import { HYPOTHESES } from "@/lib/ai/copywriter";
import { remaining } from "@/lib/spend";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";
export default async function Ads() {
  const [rows, r] = await Promise.all([creatives(), remaining("ads")]);
  const fx = config().USD_UZS_RATE;
  return (
    <AdminShell>
      <h1 style={{ fontSize: "2.4rem" }}>Реклама Meta</h1>
      <p className="muted small">Все кампании создаются выключенными. Включение проверяется сервером: утверждённый бюджет, коммерческий режим, запас 1,75× дневного бюджета. ИИ-директор каждые 15 минут сверяет расход с Meta и останавливает кампании при исчерпании лимита, устаревшей статистике или отсутствии оплат. Остаток: сегодня ${(r.day / 100).toFixed(2)}, месяц ${(r.month / 100).toFixed(2)}, всего ${(r.total / 100).toFixed(2)}.</p>
      <table>
        <thead><tr><th>Гипотеза</th><th>Язык</th><th>Статус</th><th>Расход</th><th>Показы</th><th>Клики</th><th>Оплаты</th><th>Выручка</th><th>CAC</th><th>ROAS</th><th></th></tr></thead>
        <tbody>{rows.map((c: any) => {
          const spendUzs = (Number(c.spend_cents) / 100) * fx;
          return (
            <tr key={c.id}><td>{c.hypothesis}{c.stop_reason && <div className="small muted">{c.stop_reason}</div>}</td><td>{c.lang}</td><td>{c.status}</td>
              <td>${(Number(c.spend_cents) / 100).toFixed(2)}</td><td>{c.impressions}</td><td>{c.clicks}</td><td>{c.paid_orders}</td><td>{Number(c.revenue).toLocaleString("ru-RU")}</td>
              <td>{Number(c.paid_orders) ? Math.round(spendUzs / Number(c.paid_orders)).toLocaleString("ru-RU") : "—"}</td><td>{spendUzs ? (Number(c.revenue) / spendUzs).toFixed(2) : "—"}</td>
              <td>{c.status === "paused" && <ActionButton action="ads-activate" body={{ id: c.id }} label="Включить" className="btn sm" confirmText="Включить кампанию в пределах лимитов?" />}
                {c.status === "active" && <ActionButton action="ads-pause" body={{ id: c.id }} label="Пауза" className="btn ghost sm" />}</td></tr>
          );
        })}</tbody>
      </table>

      <div className="grid g3" style={{ marginTop: 30 }}>
        <div className="card">
          <h3>Черновик текстов (Claude)</h3>
          <AdminForm action="ads-draft" submit="Сгенерировать" reset={false}>
            <select name="hypothesis">{HYPOTHESES.map((h) => <option key={h}>{h}</option>)}</select>
            <select name="lang"><option value="ru">Русский</option><option value="uz">O'zbekcha</option></select>
          </AdminForm>
        </div>
        <div className="card">
          <h3>Новая кампания (создаётся на паузе)</h3>
          <AdminForm action="ads-create" submit="Создать выключенной" multipart>
            <select name="hypothesis">{HYPOTHESES.map((h) => <option key={h}>{h}</option>)}</select>
            <select name="lang"><option value="ru">Русский</option><option value="uz">O'zbekcha</option></select>
            <label>Дневной бюджет, $<input name="daily" type="number" min="1" step="0.5" defaultValue="5" required /></label>
            <label>Заголовок<input name="headline" maxLength={40} required /></label>
            <label>Текст<textarea name="body" maxLength={300} required /></label>
            <label>Креатив (JPG, собственный или сгенерированный, без фото клиентов без согласия)<input name="image" type="file" accept="image/jpeg,image/png" required /></label>
          </AdminForm>
        </div>
      </div>
    </AdminShell>
  );
}
