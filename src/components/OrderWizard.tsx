"use client";
import { useMemo, useState } from "react";
import LooksGallery, { LookItem } from "./LooksGallery";
import AuthForm from "./AuthForm";
import type { Tariff } from "@/lib/catalog";

const ERR: Record<string, string> = {
  upload_type: "Нужен JPG, PNG или WebP.",
  upload_size: "Файл больше 12 МБ.",
  upload_count: "Максимум 5 фото.",
  consent_required: "Подтвердите согласие на обработку фото.",
  photos_required: "Загрузите хотя бы одно фото.",
  not_configured: "Оплата ещё настраивается. Попробуйте позже или напишите консультанту.",
  photo_rejected: "Фото не подходит",
  rate_limited: "Слишком много запросов, подождите минуту.",
};

export default function OrderWizard(props: { tariffs: Tariff[]; looks: LookItem[]; loggedIn: boolean; initialTariff?: string; initialLook?: string; consentText: string }) {
  const startLook = props.looks.find((l) => l.code === props.initialLook);
  const startTariff =
    props.tariffs.find((t) => t.code === props.initialTariff) ?? (startLook ? props.tariffs.find((t) => t.kind === startLook.kind) : undefined) ?? props.tariffs[1] ?? props.tariffs[0];
  const [tariff, setTariff] = useState<Tariff>(startTariff);
  const [chosen, setChosen] = useState<string[]>(startLook && startLook.kind === startTariff.kind ? [startLook.code] : []);
  const [loggedIn, setLoggedIn] = useState(props.loggedIn);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const looks = useMemo(() => props.looks.filter((l) => l.kind === tariff.kind), [props.looks, tariff]);

  function toggle(code: string) {
    setChosen((c) => (c.includes(code) ? c.filter((x) => x !== code) : c.length >= tariff.styles ? [...c.slice(1), code] : [...c, code]));
  }

  async function api(path: string, init?: RequestInit) {
    const r = await fetch(path, init);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? "internal");
    return j;
  }

  async function createOrder() {
    setBusy(true);
    setError(null);
    try {
      const utm = JSON.parse(sessionStorage.getItem("utm") ?? "{}");
      const j = await api("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tariff: tariff.code, styles: chosen, utm }) });
      setOrderId(j.id);
    } catch (e: any) {
      setError(ERR[e.message] ?? "Ошибка. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  async function upload(files: FileList | null) {
    if (!files || !orderId) return;
    setError(null);
    for (const f of Array.from(files).slice(0, 5 - thumbs.length)) {
      setBusy(true);
      const fd = new FormData();
      fd.append("photo", f);
      try {
        const r = await fetch(`/api/orders/${orderId}/photos`, { method: "POST", body: fd });
        const j = await r.json();
        if (!r.ok) setError(j.advice ? `${ERR.photo_rejected}: ${j.advice}` : ERR[j.error] ?? "Не удалось загрузить фото.");
        else setThumbs((t) => [...t, URL.createObjectURL(f)]);
      } finally {
        setBusy(false);
      }
    }
  }

  async function pay() {
    if (!orderId) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/orders/${orderId}/consent`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ marketing }) });
      const j = await api(`/api/orders/${orderId}/checkout`, { method: "POST" });
      location.href = j.url;
    } catch (e: any) {
      setError(ERR[e.message] ?? "Ошибка оплаты. Попробуйте ещё раз.");
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 50, marginTop: 30 }}>
      <section style={{ padding: 0 }}>
        <h2 style={{ fontSize: "1.8rem" }}>1. Тариф</h2>
        <div className="grid g3">
          {props.tariffs.map((t) => (
            <button key={t.code} type="button" disabled={!!orderId} className={`card ${t.code === tariff.code ? "selected" : ""}`} style={{ textAlign: "left", cursor: "pointer", font: "inherit" }}
              onClick={() => { setTariff(t); setChosen([]); }}>
              <b>{t.name}</b>
              <div className="price" style={{ fontSize: "1.8rem" }}>{new Intl.NumberFormat("ru-RU").format(t.price_uzs)} <small>сум</small></div>
              <div className="muted small">{t.photos} фото · до {t.styles} образов</div>
            </button>
          ))}
        </div>
      </section>

      <section style={{ padding: 0 }}>
        <h2 style={{ fontSize: "1.8rem" }}>2. Образы <span className="muted small">({chosen.length}/{tariff.styles})</span></h2>
        <LooksGallery looks={looks} labels={{}} selectable selected={chosen} onToggle={orderId ? undefined : toggle} />
      </section>

      <section style={{ padding: 0 }}>
        <h2 style={{ fontSize: "1.8rem" }}>3. Фото и оплата</h2>
        {!loggedIn ? (
          <div className="card"><p>Войдите или зарегистрируйтесь, чтобы заказы и результаты сохранялись в личном кабинете.</p><AuthForm onDone={() => setLoggedIn(true)} /></div>
        ) : !orderId ? (
          <button className="btn" disabled={busy || chosen.length === 0} onClick={createOrder}>{chosen.length ? "Продолжить" : "Выберите хотя бы один образ"}</button>
        ) : (
          <div className="card" style={{ display: "grid", gap: 18 }}>
            <label className="drop">
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => upload(e.target.files)} disabled={busy || thumbs.length >= 5} />
              <b>Загрузите 1–5 селфи</b>
              <div className="muted small">Лицо полностью видно, хороший свет, без фильтров и других людей в кадре. JPG/PNG/WebP до 12 МБ.</div>
            </label>
            {thumbs.length > 0 && <div className="thumbs">{thumbs.map((s) => <img key={s} src={s} alt="Загруженное фото" />)}</div>}
            <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> <span>{props.consentText} <a href="/privacy" target="_blank">Политика конфиденциальности</a>.</span></label>
            <label className="check"><input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} /> <span>Необязательно: разрешаю показывать готовые фото в рекламе и соцсетях NUR Beauty AI.</span></label>
            <button className="btn gold" disabled={busy || !consent || thumbs.length === 0} onClick={pay}>Оплатить {new Intl.NumberFormat("ru-RU").format(tariff.price_uzs)} сум через Payme</button>
            <div className="muted small">Оплата проходит на защищённой странице Payme. Данные карты мы не получаем. <a href="/refunds">Правила возврата</a>.</div>
          </div>
        )}
        {error && <p className="alert" role="alert">{error}</p>}
      </section>
    </div>
  );
}
