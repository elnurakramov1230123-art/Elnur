import { notFound, redirect } from "next/navigation";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import StatusPill from "@/components/StatusPill";
import OrderActions from "@/components/OrderActions";
import { currentCustomer } from "@/lib/auth/session";
import { getCustomerOrder } from "@/lib/orders";
import { resultFiles } from "@/lib/imagegen/pipeline";
import { one } from "@/lib/db";

export const dynamic = "force-dynamic";
export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await currentCustomer();
  if (!me) redirect("/login");
  const { id } = await params;
  const o = await getCustomerOrder(id, me.id);
  if (!o) notFound();
  const files = await resultFiles(o);
  const anyFiles = await one<{ n: string }>(`SELECT COUNT(*) n FROM order_files WHERE order_id=$1 AND deleted_at IS NULL`, [id]);
  return (
    <>
      <Nav />
      <main className="page">
        <div className="container">
          <div className="eyebrow">Заказ №{o.number}</div>
          <h1 style={{ fontSize: "2.6rem" }}>{o.tariff_code} <StatusPill status={o.status} /></h1>
          {["paid", "generating"].includes(o.status) && <p className="notice">Мы создаём ваши фото. Обычно это занимает до часа — обновите страницу позже.</p>}
          {o.status === "qa_failed" && <p className="notice">Часть фото не прошла нашу проверку качества — мы перегенерируем их автоматически. Если не получится, вернём деньги.</p>}
          {files.length > 0 && (
            <>
              <h2 style={{ fontSize: "1.8rem", marginTop: 30 }}>Ваши фото</h2>
              <div className="results">
                {files.map((f) => (
                  <a key={f.id} href={`/api/orders/${o.id}/files/${f.id}`} target="_blank" download><img src={`/api/orders/${o.id}/files/${f.id}`} alt="Результат" loading="lazy" /></a>
                ))}
              </div>
              <p className="muted small">Результаты хранятся 30 дней — скачайте их.</p>
            </>
          )}
          <OrderActions id={o.id} status={o.status} hasFiles={Number(anyFiles!.n) > 0} />
        </div>
      </main>
      <Footer />
    </>
  );
}
