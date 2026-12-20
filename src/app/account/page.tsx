import Link from "next/link";
import { redirect } from "next/navigation";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import StatusPill from "@/components/StatusPill";
import LogoutButton from "@/components/LogoutButton";
import { currentCustomer } from "@/lib/auth/session";
import { listCustomerOrders } from "@/lib/orders";

export const dynamic = "force-dynamic";
export default async function Account() {
  const me = await currentCustomer();
  if (!me) redirect("/login");
  const orders = await listCustomerOrders(me.id);
  return (
    <>
      <Nav />
      <main className="page">
        <div className="container">
          <div className="eyebrow">Личный кабинет</div>
          <h1 style={{ fontSize: "2.8rem" }}>{me.name || me.email}</h1>
          <div style={{ display: "flex", gap: 10, marginBottom: 30 }}><Link className="btn" href="/order">Новый заказ</Link><LogoutButton /></div>
          <h2 style={{ fontSize: "1.8rem" }}>История заказов</h2>
          {orders.length === 0 ? <p className="muted">Заказов пока нет.</p> : (
            <table>
              <thead><tr><th>№</th><th>Тариф</th><th>Сумма</th><th>Статус</th><th>Дата</th></tr></thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td><Link href={`/account/orders/${o.id}`}>№{o.number}</Link></td>
                    <td>{o.tariff_code}</td>
                    <td>{new Intl.NumberFormat("ru-RU").format(Number(o.amount_tiyin) / 100)} сум</td>
                    <td><StatusPill status={o.status} /></td>
                    <td>{new Date(o.created_at).toLocaleDateString("ru-RU")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </main>
      <Footer />
    </>
  );
}
