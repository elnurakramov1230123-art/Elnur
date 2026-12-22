import AdminShell from "@/components/admin/Shell";
import { ActionButton } from "@/components/admin/Action";
import StatusPill from "@/components/StatusPill";
import { q } from "@/lib/db";

export const dynamic = "force-dynamic";
export default async function Orders() {
  const [cards, esc, refunds, orders, payments] = await Promise.all([
    q(`SELECT cp.*, o.number FROM card_payments cp JOIN orders o ON o.id=cp.order_id ORDER BY (cp.status='pending') DESC, cp.created_at DESC LIMIT 50`),
    q(`SELECT * FROM escalations WHERE status='open' ORDER BY created_at DESC LIMIT 50`),
    q(`SELECT r.*, o.number FROM refunds r JOIN orders o ON o.id=r.order_id ORDER BY r.created_at DESC LIMIT 30`),
    q(`SELECT o.*, c.email, c.telegram_chat_id FROM orders o JOIN customers c ON c.id=o.customer_id ORDER BY o.created_at DESC LIMIT 100`),
    q(`SELECT t.*, o.number FROM payme_transactions t JOIN orders o ON o.id=t.order_id ORDER BY t.created_at DESC LIMIT 50`),
  ]);
  return (
    <AdminShell>
      <h1 style={{ fontSize: "2.4rem" }}>Заказы и обращения</h1>
      <h2 style={{ fontSize: "1.6rem" }}>Переводы на карту ({cards.filter((c: any) => c.status === "pending").length} ждут проверки)</h2>
      <p className="small muted">Подтверждайте, только если деньги действительно пришли на карту: чек можно подделать.</p>
      {cards.length === 0 ? <p className="muted">Переводов пока не было.</p> : (
        <table><thead><tr><th>Заказ</th><th>Сумма</th><th>Чек</th><th>Статус</th><th>Получен</th><th></th></tr></thead><tbody>{cards.map((c: any) => (
          <tr key={c.id}><td>№{c.number}</td><td>{(Number(c.amount_tiyin) / 100).toLocaleString("ru-RU")}</td>
            <td><a href={`/api/admin-receipt/${c.id}`} target="_blank">открыть</a></td><td>{c.status}</td>
            <td className="small">{new Date(c.created_at).toLocaleString("ru-RU")}</td>
            <td>{c.status === "pending" && <><ActionButton action="card-decision" body={{ id: c.id, decision: "confirm" }} label="Деньги пришли" className="btn sm" confirmText="Вы видите эти деньги в своём банке?" /> <ActionButton action="card-decision" body={{ id: c.id, decision: "reject" }} label="Не пришли" className="btn ghost sm" /></>}</td></tr>
        ))}</tbody></table>
      )}

      <h2 style={{ fontSize: "1.6rem", marginTop: 30 }}>Требуют вашего решения ({esc.length})</h2>
      {esc.length === 0 ? <p className="muted">Нет открытых обращений.</p> : (
        <table><tbody>{esc.map((e: any) => (
          <tr key={e.id}><td><span className="pill err">{e.kind}</span></td><td>{e.summary}</td><td className="small">{new Date(e.created_at).toLocaleString("ru-RU")}</td>
            <td><ActionButton action="resolve-escalation" body={{ id: e.id }} label="Решено" className="btn ghost sm" /></td></tr>
        ))}</tbody></table>
      )}

      <h2 style={{ fontSize: "1.6rem", marginTop: 30 }}>Возвраты</h2>
      <table><thead><tr><th>Заказ</th><th>Сумма</th><th>Причина</th><th>Статус</th><th></th></tr></thead><tbody>{refunds.map((r: any) => (
        <tr key={r.id}><td>№{r.number}</td><td>{(Number(r.amount_tiyin) / 100).toLocaleString("ru-RU")}</td><td className="small">{r.reason}</td><td>{r.status}</td>
          <td>{r.status === "requested" && <><ActionButton action="refund" body={{ id: r.id, decision: "approve" }} label="Одобрить" className="btn sm" /> <ActionButton action="refund" body={{ id: r.id, decision: "reject" }} label="Отклонить" className="btn ghost sm" /></>}
            {r.status === "approved" && cards.some((c: any) => c.order_id === r.order_id && c.status === "confirmed") && <ActionButton action="card-refund-done" body={{ id: r.id }} label="Деньги возвращены" className="btn ghost sm" confirmText="Вы вернули перевод клиенту?" />}</td></tr>
      ))}</tbody></table>
      <p className="small muted">Одобренный возврат проводится отменой транзакции в кабинете Payme Business — Payme сообщит серверу, и заказ получит статус «Возврат».</p>

      <h2 style={{ fontSize: "1.6rem", marginTop: 30 }}>Заказы</h2>
      <table><thead><tr><th>№</th><th>Клиент</th><th>Канал</th><th>Тариф</th><th>Сумма</th><th>Статус</th><th>Создан</th><th></th></tr></thead><tbody>{orders.map((o: any) => (
        <tr key={o.id}><td>{o.number}</td><td className="small">{o.email ?? `tg:${o.telegram_chat_id ?? "—"}`}</td><td>{o.channel}</td><td>{o.tariff_code}</td>
          <td>{(Number(o.amount_tiyin) / 100).toLocaleString("ru-RU")}</td><td><StatusPill status={o.status} />{o.error && <div className="small alert">{o.error}</div>}</td>
          <td className="small">{new Date(o.created_at).toLocaleString("ru-RU")}</td>
          <td>{["qa_failed", "paid", "delivered"].includes(o.status) && <ActionButton action="regenerate" body={{ id: o.id }} label="Перегенерировать" className="btn ghost sm" confirmText="Запустить генерацию заново (расход в пределах лимита)?" />}</td></tr>
      ))}</tbody></table>

      <h2 style={{ fontSize: "1.6rem", marginTop: 30 }}>Платежи Payme (сверка)</h2>
      <table><thead><tr><th>Заказ</th><th>Payme ID</th><th>Сумма</th><th>Состояние</th><th>Режим</th><th>Создана</th><th>Проведена</th></tr></thead><tbody>{payments.map((t: any) => (
        <tr key={t.id}><td>№{t.number}</td><td className="small">{t.payme_id}</td><td>{(Number(t.amount_tiyin) / 100).toLocaleString("ru-RU")}</td>
          <td>{({ "1": "создана", "2": "проведена", "-1": "отменена", "-2": "возврат" } as Record<string, string>)[String(t.state)]}</td><td>{t.mode}</td>
          <td className="small">{new Date(Number(t.create_time)).toLocaleString("ru-RU")}</td><td className="small">{Number(t.perform_time) ? new Date(Number(t.perform_time)).toLocaleString("ru-RU") : "—"}</td></tr>
      ))}</tbody></table>
    </AdminShell>
  );
}
