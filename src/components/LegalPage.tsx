import Nav from "./Nav";
import Footer from "./Footer";
export default function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (<><Nav /><main className="page"><div className="container prose"><h1 style={{ fontSize: "2.8rem" }}>{title}</h1>{children}<p className="muted small">Редакция от 20.12.2026. Реквизиты продавца указаны в публичной оферте.</p></div></main><Footer /></>);
}
