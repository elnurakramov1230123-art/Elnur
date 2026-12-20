import Link from "next/link";
import AdminShell from "@/components/admin/Shell";
import { ActionButton } from "@/components/admin/Action";
import { summary, periodOf, daily, funnel, health } from "@/lib/metrics";
import { isKilled, getSetting } from "@/lib/settings";
import { remaining } from "@/lib/spend";

export const dynamic = "force-dynamic";
const fmt = (n: number | null | undefined) => (n === null || n === undefined ? "—" : new Intl.NumberFormat("ru-RU").format(Math.round(n)));
const STEPS = ["visit", "order_page", "order_created", "photos_uploaded", "invoice", "paid", "delivered"];
const STEP_RU: Record<string, string> = { visit: "Визиты", order_page: "Страница заказа", order_created: "Заказ создан", photos_uploaded: "Фото загружены", invoice: "Счёт выставлен", paid: "Оплачено", delivered: "Выдано" };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const p = ((await searchParams).p ?? "week") as "day" | "week" | "month" | "all";
  const [s, days, f, h, killed, mode, commercial, ads] = await Promise.all([
    summary(periodOf(p)), daily(p === "day" ? 7 : p === "week" ? 14 : 30), funnel(periodOf(p)), health(), isKilled(), getSetting<string>("payme_mode"), getSetting<boolean>("commercial_mode"), remaining("ads"),
  ]);
  const max = Math.max(1, ...days.map((d) => Number(d.revenue)));
  const fm = new Map(f.map((x) => [x.step, Number(x.n)]));
  const kpis: [string, string][] = [
    ["Выручка (нетто)", fmt(s.revenue)], ["Получено платежей", fmt(s.received)], ["Маржинальный доход", fmt(s.contributionMargin)], ["Реклама", fmt(s.adSpend)],
    ["Генерация", fmt(s.generationCost)], ["Claude", fmt(s.llmCost)], ["Комиссии Payme", fmt(s.paymentFees)], ["Возвраты", fmt(s.refunded)],
    ["Заказов", fmt(s.orders)], ["Оплачено", fmt(s.paidOrders)], ["Средний чек", fmt(s.avgCheck)], ["CAC", fmt(s.cac)],
    ["ROAS", s.roas === null ? "—" : String(s.roas)], ["Конверсия", s.conversion === null ? "—" : `${s.conversion}%`], ["Повторные покупки", fmt(s.repeatPurchases)], ["Новые клиенты", fmt(s.newPayingCustomers)],
  ];
  return (
    <AdminShell>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
        <h1 style={{ fontSize: "2.4rem" }}>Дашборд</h1>
        <div className="tabs">{(["day", "week", "month", "all"] as const).map((k) => <Link key={k} href={`/admin?p=${k}`} className={`tab ${k === p ? "on" : ""}`}>{{ day: "День", week: "Неделя", month: "Месяц", all: "Всё время" }[k]}</Link>)}</div>
      </div>
      <p className="small muted">Суммы в сумах. Выручка считается только по реальным платежам: боевые Payme и переводы на карту, подтверждённые вами. Режим Payme: <b>{mode === "live" ? "БОЕВОЙ" : "песочница"}</b> · Коммерческий режим: <b>{commercial ? "включён" : "выключен"}</b> · Остаток рекламного бюджета: сегодня ${(ads.day / 100).toFixed(2)}, всего ${(ads.total / 100).toFixed(2)}</p>
      <div className="kpis">{kpis.map(([l, v]) => <div className="kpi" key={l}><div className="l">{l}</div><div className="v">{v}</div></div>)}</div>

      <div className="card" style={{ marginBottom: 24 }}>
        <b>Выручка по дням</b>
        <div className="bars">{days.map((d) => <div key={d.day} title={`${d.day}: ${fmt(Number(d.revenue))} сум, ${d.orders} заказов, реклама $${(Number(d.ad_cents) / 100).toFixed(2)}`} style={{ height: `${(Number(d.revenue) / max) * 100}%` }} />)}</div>
        <div className="small muted">{days[0]?.day} — {days[days.length - 1]?.day}</div>
      </div>

      <div className="grid g3" style={{ marginBottom: 24 }}>
        <div className="card">
          <b>Воронка</b>
          <table><tbody>{STEPS.map((st, i) => {
            const n = fm.get(st) ?? 0, prev = i ? fm.get(STEPS[i - 1]) ?? 0 : 0;
            return <tr key={st}><td>{STEP_RU[st]}</td><td>{n}</td><td className="muted">{i && prev ? `${Math.round((n / prev) * 100)}%` : ""}</td></tr>;
          })}</tbody></table>
        </div>
        <div className="card">
          <b>Состояние системы</b>
          <pre className="small" style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(h, null, 2)}</pre>
        </div>
        <div className="card">
          <b>Экстренная остановка</b>
          <p className="small muted">Мгновенно ставит всю рекламу на паузу, останавливает генерацию и блокирует любые расходы.</p>
          {killed ? <ActionButton action="kill-switch" body={{ on: false }} label="Снять остановку" className="btn" confirmText="Возобновить работу?" />
            : <ActionButton action="kill-switch" body={{ on: true }} label="⛔ ОСТАНОВИТЬ ВСЁ" className="btn danger" confirmText="Остановить рекламу и все автономные процессы?" />}
        </div>
      </div>
    </AdminShell>
  );
}
