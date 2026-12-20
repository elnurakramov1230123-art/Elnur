import Link from "next/link";
import { getLang, t } from "@/lib/i18n";
import LangSwitch from "./LangSwitch";

export default async function Nav() {
  const l = await getLang();
  return (
    <header className="nav">
      <div className="container">
        <Link href="/" className="logo">
          <b>NUR</b> Beauty AI
        </Link>
        <nav className="nav-links">
          <Link href="/#looks" className="hide-m">{t("nav_looks", l)}</Link>
          <Link href="/#prices" className="hide-m">{t("nav_prices", l)}</Link>
          <Link href="/account">{t("nav_account", l)}</Link>
          <LangSwitch current={l} />
          <Link href="/order" className="btn sm">{t("cta_order", l)}</Link>
        </nav>
      </div>
    </header>
  );
}
