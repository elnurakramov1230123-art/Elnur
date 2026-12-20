"use client";
import { useEffect, useRef, useState } from "react";

type M = { role: "me" | "bot"; text: string };
const GREETING: Record<string, string> = {
  ru: "Здравствуйте! Я виртуальный консультант NUR Beauty AI. Помогу выбрать образ и тариф или отвечу на вопросы о заказе.",
  uz: "Assalomu alaykum! Men NUR Beauty AI virtual maslahatchisiman. Obraz va tarif tanlashda yordam beraman.",
  en: "Hi! I'm the NUR Beauty AI virtual assistant. I can help you choose a look and plan, or answer order questions.",
};

export default function ChatWidget({ lang }: { lang: string }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<M[]>([{ role: "bot", text: GREETING[lang] ?? GREETING.ru }]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ behavior: "smooth" }), [msgs, open]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setText("");
    setMsgs((m) => [...m, { role: "me", text: t }]);
    setBusy(true);
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: t, lang }) });
      const j = await r.json();
      setMsgs((m) => [...m, { role: "bot", text: j.reply ?? "Консультант временно недоступен. Напишите нам в Telegram." }]);
    } catch {
      setMsgs((m) => [...m, { role: "bot", text: "Нет связи. Попробуйте ещё раз." }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {open && (
        <div className="chat-box" role="dialog" aria-label="Чат с консультантом">
          <div className="chat-head"><b>Консультант NUR</b><div className="small muted">Виртуальный ассистент (ИИ)</div></div>
          <div className="chat-msgs">
            {msgs.map((m, i) => <div key={i} className={`msg ${m.role}`}>{m.text}</div>)}
            {busy && <div className="msg bot">…</div>}
            <div ref={end} />
          </div>
          <form className="chat-in" onSubmit={send}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ваш вопрос…" maxLength={2000} aria-label="Сообщение" />
            <button className="btn sm" disabled={busy}>→</button>
          </form>
        </div>
      )}
      <button className="btn gold chat-fab" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Закрыть" : "💬 Консультант"}</button>
    </>
  );
}
