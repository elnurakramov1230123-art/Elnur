import { q, one } from "./db";
import { audit } from "./audit";

export type Tariff = { code: string; name: string; kind: string; price_uzs: number; min_price_uzs: number; max_price_uzs: number; photos: number; styles: number; active: boolean };
export type Style = { code: string; kind: string; title_ru: string; title_uz: string; title_en: string; prompt: string };

const num = (t: any): Tariff => ({ ...t, price_uzs: Number(t.price_uzs), min_price_uzs: Number(t.min_price_uzs), max_price_uzs: Number(t.max_price_uzs) });

export async function listTariffs(): Promise<Tariff[]> {
  return (await q(`SELECT * FROM tariffs WHERE active ORDER BY sort`)).map(num);
}
export async function getTariff(code: string): Promise<Tariff | null> {
  const t = await one(`SELECT * FROM tariffs WHERE code=$1 AND active`, [code]);
  return t ? num(t) : null;
}
export async function listStyles(kind?: string): Promise<Style[]> {
  return q(`SELECT * FROM styles WHERE active AND ($1::text IS NULL OR kind=$1) ORDER BY sort`, [kind ?? null]);
}
/** Price changes are only allowed inside the [min,max] band (also enforced by a DB CHECK). */
export async function setPrice(code: string, priceUzs: number, actor: string) {
  const t = await one(`SELECT * FROM tariffs WHERE code=$1`, [code]);
  if (!t) throw new Error("unknown tariff");
  if (priceUzs < Number(t.min_price_uzs) || priceUzs > Number(t.max_price_uzs)) throw new Error("price outside approved range");
  await q(`UPDATE tariffs SET price_uzs=$2 WHERE code=$1`, [code, priceUzs]);
  await audit(actor, "tariff.price", code, { from: Number(t.price_uzs), to: priceUzs });
}
export function styleTitle(s: Style, lang: string) {
  return lang === "uz" ? s.title_uz : lang === "en" ? s.title_en : s.title_ru;
}
export function formatUzs(n: number) {
  return new Intl.NumberFormat("ru-RU").format(n) + " сум";
}
