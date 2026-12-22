import Link from "next/link";
import Nav from "@/components/Nav";
import Footer from "@/components/Footer";
import ChatWidget from "@/components/ChatWidget";
import LooksGallery from "@/components/LooksGallery";
import VisitTracker from "@/components/VisitTracker";
import { getLang, t } from "@/lib/i18n";
import { listTariffs } from "@/lib/catalog";
import { looksFor } from "@/lib/looks";

export const dynamic = "force-dynamic";

const FAQ = [
  ["Насколько фото будут похожи на меня?", "Модель сохраняет черты лица по вашим селфи, а каждое фото проходит автоматическую проверку сходства и анатомии перед выдачей. Чем чётче исходные фото, тем точнее результат. Это ИИ-изображения, а не ретушь конкретного снимка."],
  ["Что происходит с моими фото?", "Фото хранятся в зашифрованном виде и используются только для вашего заказа. Исходники удаляются автоматически через 72 часа после выполнения заказа, результаты — через 30 дней. Удалить всё можно в любой момент в личном кабинете."],
  ["Используете ли вы мои фото в рекламе?", "Нет — только если вы отдельно отметили согласие на это при заказе."],
  ["Как оплатить?", "Через Payme: картой Uzcard, Humo и другими способами, доступными на странице Payme. Мы не видим и не храним данные карт."],
  ["Что если результат не получится?", "Если фото не прошли проверку качества, мы перегенерируем их. Если и это не поможет — вернём деньги по правилам возврата."],
];

export default async function Home() {
  const l = await getLang();
  const [tariffs, looks] = await Promise.all([listTariffs(), looksFor(l)]);
  const kindLabels = { photoshoot: t("kind_photoshoot", l), tryon: t("kind_tryon", l), style: t("kind_style", l) };
  const fmt = (n: number) => new Intl.NumberFormat("ru-RU").format(n);
  const featured = "STANDARD";
  const heroImg = looks.find((x) => x.image)?.image;
  return (
    <>
      <Nav />
      <VisitTracker />
      <main>
        <section className="hero">
          <div className="container">
            <div className="reveal">
              <div className="eyebrow">{t("hero_eyebrow", l)}</div>
              <h1>{t("hero_title", l)}</h1>
              <p className="lead">{t("hero_lead", l)}</p>
              <div className="hero-actions">
                <Link className="btn" href="/order">{t("cta_order", l)}</Link>
                <Link className="btn ghost" href="/order?tariff=BEAUTY">{t("kind_tryon", l)}</Link>
              </div>
            </div>
            <div className="hero-art reveal" aria-hidden={!heroImg}>
              {heroImg && <img src={heroImg} alt="" />}
              <div className="tag">🔒 {t("hero_tag", l)}</div>
            </div>
          </div>
        </section>

        <section id="how">
          <div className="container">
            <div className="section-head"><div className="eyebrow">01</div><h2>{t("how_title", l)}</h2></div>
            <div className="grid g3">
              {(["how1", "how2", "how3", "how4"] as const).map((k, i) => (
                <div className="card" key={k}><div className="step-n">0{i + 1}</div><h3>{t(k, l)}</h3></div>
              ))}
            </div>
          </div>
        </section>

        <section id="looks">
          <div className="container">
            <div className="section-head"><div className="eyebrow">02</div><h2>{t("looks_title", l)}</h2></div>
            <LooksGallery looks={looks} labels={kindLabels} />
          </div>
        </section>

        <section id="prices">
          <div className="container">
            <div className="section-head"><div className="eyebrow">03</div><h2>{t("prices_title", l)}</h2></div>
            <div className="grid g3">
              {tariffs.map((p) => (
                <div key={p.code} className={`card plan ${p.code === featured ? "featured" : ""}`}>
                  <div className="eyebrow">{kindLabels[p.kind as keyof typeof kindLabels]}</div>
                  <h3>{p.name}</h3>
                  <div className="price">{fmt(p.price_uzs)} <small>{t("sum", l)}</small></div>
                  <ul>
                    <li>{p.photos} {t("photos", l)}</li>
                    <li>{p.styles} {t("looks_n", l)}</li>
                  </ul>
                  <Link className="btn" href={`/order?tariff=${p.code}`}>{t("choose", l)}</Link>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="faq">
          <div className="container prose">
            <h2>{t("faq_title", l)}</h2>
            {FAQ.map(([q, a]) => (
              <details key={q} className="card" style={{ marginBottom: 12 }}>
                <summary style={{ cursor: "pointer", fontWeight: 600 }}>{q}</summary>
                <p className="muted">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <Footer />
      <ChatWidget lang={l} />
    </>
  );
}
