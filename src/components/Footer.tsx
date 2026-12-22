import Link from "next/link";
export default function Footer() {
  return (
    <footer>
      <div className="container">
        <div>
          <div className="logo" style={{ fontSize: "1.2rem" }}><b>NUR</b> Beauty AI</div>
          <div className="small">Изображения создаются искусственным интеллектом. Консультант на сайте и в Telegram — виртуальный.</div>
        </div>
        <div>
          <Link href="/privacy">Конфиденциальность</Link>
          <Link href="/refunds">Возвраты</Link>
          <Link href="/terms">Оферта</Link>
        </div>
      </div>
    </footer>
  );
}
