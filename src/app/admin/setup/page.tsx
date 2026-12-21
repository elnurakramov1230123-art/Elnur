import AdminShell from "@/components/admin/Shell";
import { AdminForm, ActionButton } from "@/components/admin/Action";
import { SECRET_FIELDS, secretStatus } from "@/lib/secrets";
import { getLimits } from "@/lib/spend";
import { getSetting } from "@/lib/settings";
import { config } from "@/lib/config";
import { listTariffs } from "@/lib/catalog";

export const dynamic = "force-dynamic";

const GROUPS: { key: string; title: string; help: string; verify?: string }[] = [
  { key: "claude", title: "1. Claude API (необязательно, платно)", help: "Можно пропустить. Без ключа бот работает на кнопках: тарифы, образы, фото, оплата. С ключом (console.anthropic.com → API Keys, нужна оплата) бот отвечает сам и проверяет качество фото.", verify: "claude" },
  { key: "imagegen", title: "2. Генерация изображений (fal.ai, платно)", help: "Можно пропустить: оплаченные заказы подождут, а вам придёт уведомление. Нужен вместе с ключом Claude. Ключ из fal.ai → Dashboard → Keys. Модель по умолчанию fal-ai/nano-banana-pro/edit, ~15 центов за фото (fal.ai, декабрь 2026).", verify: "imagegen" },
  { key: "telegram", title: "3. Telegram-бот", help: "Создайте бота в @BotFather, вставьте токен, нажмите «Проверить» и «Подключить вебхук». Chat id владельца — для ежедневных отчётов (узнать: напишите боту @userinfobot).", verify: "telegram" },
  { key: "payme", title: "4. Payme Business", help: "В кабинете Payme Business: ID кассы, тестовый ключ и боевой ключ. В настройках кассы укажите адрес обработчика: {APP}/api/payme. Сначала пройдите тесты в песочнице (test.paycom.uz).", verify: "payme" },
  { key: "card", title: "4б. Оплата переводом на карту", help: "Номер вашей карты Uzcard/Humo и имя получателя. Бот и сайт покажут их клиенту с точной суммой; клиент присылает чек, а вам в Telegram приходит чек с кнопками. Заказ считается оплаченным только после вашего подтверждения. Чтобы получать чеки в Telegram, заполните chat id владельца в пункте 3." },
  { key: "meta", title: "5. Instagram Business и Meta Ads", help: "Business Manager → System user → токен с правами ads_management, ads_read, pages_messaging, instagram_basic, instagram_manage_messages, instagram_manage_comments, instagram_content_publish. Рекламный аккаунт — в USD. Вебхук: {APP}/api/meta/webhook.", verify: "meta" },
];

export default async function Setup() {
  const [status, limits, mode, commercial, tariffs] = await Promise.all([secretStatus(), getLimits(), getSetting<string>("payme_mode"), getSetting<boolean>("commercial_mode"), listTariffs()]);
  const st = new Map(status.map((s) => [s.name, s]));
  const app = config().APP_URL;
  return (
    <AdminShell>
      <h1 style={{ fontSize: "2.4rem" }}>Мастер подключения</h1>
      <p className="muted">Все ключи вводятся только здесь, по HTTPS, и хранятся на сервере в зашифрованном виде. Никогда не отправляйте ключи в чат.</p>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>0. Хостинг и домен</h3>
        <table><tbody>
          <tr><td>Адрес сайта (APP_URL)</td><td>{app} {app.startsWith("https://") ? <span className="pill ok">HTTPS</span> : <span className="pill err">нужен HTTPS</span>}</td></tr>
          <tr><td>Шифрование (MASTER_KEY)</td><td>{config().MASTER_KEY ? <span className="pill ok">задан</span> : <span className="pill err">не задан</span>}</td></tr>
          <tr><td>Жёсткий потолок расходов сервера</td><td>${config().HARD_SPEND_CAP_USD} (меняется только в переменных сервера)</td></tr>
          <tr><td>Хранение фото</td><td>{config().STORAGE_DIR} · исходники {config().SOURCE_RETENTION_HOURS} ч · результаты {config().RESULT_RETENTION_DAYS} дн.</td></tr>
        </tbody></table>
        <p className="small muted">Инструкция по развёртыванию: docs/DEPLOY.md в репозитории.</p>
      </div>

      {GROUPS.map((g) => (
        <div className="card" key={g.key} style={{ marginBottom: 20 }}>
          <h3>{g.title}</h3>
          <p className="small muted">{g.help.replaceAll("{APP}", app)}</p>
          <table><tbody>
            {Object.entries(SECRET_FIELDS).filter(([, f]) => f.group === g.key).map(([name, f]) => {
              const s = st.get(name);
              return (
                <tr key={name}>
                  <td style={{ width: "45%" }}>{f.label}</td>
                  <td>{s ? <><span className="pill ok">задан …{"plain" in f ? s.last4 : s.last4}</span>{s.verify_error && <div className="small alert">{s.verify_error}</div>}</> : <span className="pill">не задан</span>}</td>
                  <td><AdminForm action="secret" submit="Сохранить"><input type="hidden" name="name" value={name} /><input name="value" type={"plain" in f ? "text" : "password"} autoComplete="off" required /></AdminForm></td>
                </tr>
              );
            })}
          </tbody></table>
          <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
            {g.verify && <ActionButton action="verify" body={{ integration: g.verify }} label="Проверить подключение" className="btn ghost sm" />}
            {g.key === "telegram" && <ActionButton action="telegram-webhook" body={{}} label="Подключить вебхук" className="btn ghost sm" />}
          </div>
        </div>
      ))}

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>6. Лимиты расходов (USD)</h3>
        <p className="small muted">По умолчанию все лимиты равны нулю — сервер не тратит ни цента. Ваше сохранение — это однократное подтверждение бюджета. Лимит «всего» для рекламы — это общий тестовый бюджет. ИИ не может менять эти значения.</p>
        <table>
          <thead><tr><th>Категория</th><th>День</th><th>Месяц</th><th>Всего</th><th>Подтверждено</th><th></th></tr></thead>
          <tbody>{limits.map((l: any) => (
            <tr key={l.category}>
              <td>{{ ads: "Реклама Meta", generation: "Генерация фото", llm: "Claude API" }[l.category as string]}</td>
              <td>${(l.daily_cents / 100).toFixed(2)}</td><td>${(l.monthly_cents / 100).toFixed(2)}</td><td>${(l.total_cents / 100).toFixed(2)}</td>
              <td className="small">{l.approved_at ? new Date(l.approved_at).toLocaleString("ru-RU") : "нет"}</td>
              <td><AdminForm action="limits" submit="Утвердить"><input type="hidden" name="category" value={l.category} />
                <input name="daily" type="number" step="0.01" min="0" placeholder="день $" required /><input name="monthly" type="number" step="0.01" min="0" placeholder="месяц $" required /><input name="total" type="number" step="0.01" min="0" placeholder="всего $" required /></AdminForm></td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <h3>7. Цены</h3>
        <p className="small muted">Цена меняется только в пределах утверждённого диапазона.</p>
        <table><tbody>{tariffs.map((t) => (
          <tr key={t.code}><td>{t.name}</td><td>{t.price_uzs.toLocaleString("ru-RU")} сум</td><td className="small muted">{t.min_price_uzs.toLocaleString("ru-RU")}–{t.max_price_uzs.toLocaleString("ru-RU")}</td>
            <td><AdminForm action="price" submit="Изменить"><input type="hidden" name="code" value={t.code} /><input name="price" type="number" min={t.min_price_uzs} max={t.max_price_uzs} step="1000" required /></AdminForm></td></tr>
        ))}</tbody></table>
      </div>

      <div className="card">
        <h3>8. Запуск</h3>
        <p>Payme: <b>{mode === "live" ? "боевой режим" : "песочница"}</b>. Коммерческий режим (разрешение рекламе запускаться): <b>{commercial ? "включён" : "выключен"}</b>.</p>
        <p className="small muted">Боевой режим Payme включается только после успешного тестового платежа в песочнице. Коммерческий режим разрешает рекламному агенту включать кампании в пределах лимитов.</p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          {mode === "live" ? <ActionButton action="payme-mode" body={{ mode: "test" }} label="Вернуть Payme в песочницу" className="btn ghost sm" />
            : <ActionButton action="payme-mode" body={{ mode: "live" }} label="Включить боевой Payme" className="btn gold sm" prompt={{ key: "confirm", text: "Введите ВКЛЮЧИТЬ для подтверждения приёма реальных платежей" }} />}
          {commercial ? <ActionButton action="commercial-mode" body={{ on: false }} label="Выключить коммерческий режим" className="btn ghost sm" />
            : <ActionButton action="commercial-mode" body={{ on: true }} label="Запустить коммерческий режим" className="btn gold sm" prompt={{ key: "confirm", text: "Введите ЗАПУСК для подтверждения" }} />}
        </div>
      </div>
    </AdminShell>
  );
}
