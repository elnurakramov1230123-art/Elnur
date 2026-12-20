import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import OrderWizard from "@/components/OrderWizard";
import VisitTracker from "@/components/VisitTracker";
import { listTariffs } from "@/lib/catalog";
import { looksFor } from "@/lib/looks";
import { getLang } from "@/lib/i18n";
import { currentCustomer } from "@/lib/auth/session";
import { CONSENT_TEXT } from "@/lib/orders";

export const dynamic = "force-dynamic";

export default async function OrderPage({ searchParams }: { searchParams: Promise<{ tariff?: string; look?: string }> }) {
  const sp = await searchParams;
  const l = await getLang();
  const [tariffs, looks, me] = await Promise.all([listTariffs(), looksFor(l), currentCustomer()]);
  return (
    <>
      <Nav />
      <VisitTracker step="order_page" />
      <main className="page">
        <div className="container">
          <div className="eyebrow">Новый заказ</div>
          <h1 style={{ fontSize: "clamp(2.2rem,5vw,3.6rem)" }}>Создадим ваши фото</h1>
          <OrderWizard tariffs={tariffs} looks={looks} loggedIn={!!me} initialTariff={sp.tariff} initialLook={sp.look} consentText={CONSENT_TEXT} />
        </div>
      </main>
      <Footer />
    </>
  );
}
