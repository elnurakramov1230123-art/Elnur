import { cookies } from "next/headers";

export type Lang = "ru" | "uz" | "en";
export async function getLang(): Promise<Lang> {
  const v = (await cookies()).get("lang")?.value;
  return v === "uz" || v === "en" ? v : "ru";
}

const d = {
  nav_looks: { ru: "Образы", uz: "Obrazlar", en: "Looks" },
  nav_prices: { ru: "Тарифы", uz: "Tariflar", en: "Pricing" },
  nav_how: { ru: "Как это работает", uz: "Qanday ishlaydi", en: "How it works" },
  nav_account: { ru: "Кабинет", uz: "Kabinet", en: "Account" },
  cta_order: { ru: "Создать фотосессию", uz: "Fotosessiya yaratish", en: "Create a photoshoot" },
  hero_eyebrow: { ru: "ИИ-фотостудия · Ташкент", uz: "AI-fotostudiya · Toshkent", en: "AI photo studio · Tashkent" },
  hero_title: { ru: "Профессиональная фотосессия — без студии и фотографа", uz: "Professional fotosessiya — studiya va fotografsiz", en: "A professional photoshoot — no studio, no photographer" },
  hero_lead: {
    ru: "Загрузите несколько селфи — получите реалистичные портреты в выбранных образах, примерьте новую причёску, цвет волос или макияж. Результат приходит автоматически, обычно в течение часа.",
    uz: "Bir nechta selfi yuklang — tanlangan obrazlarda real portretlar oling, yangi soch turmagi, soch rangi yoki makiyajni sinab ko'ring. Natija avtomatik, odatda bir soat ichida keladi.",
    en: "Upload a few selfies and get realistic portraits in the looks you choose, or try on a new haircut, hair colour or makeup. Results arrive automatically, usually within an hour.",
  },
  hero_tag: { ru: "Фото — только с вашего согласия", uz: "Suratlar — faqat roziligingiz bilan", en: "Your photos are used only with your consent" },
  how_title: { ru: "Как это работает", uz: "Qanday ishlaydi", en: "How it works" },
  how1: { ru: "Выберите тариф и образы", uz: "Tarif va obrazlarni tanlang", en: "Choose a plan and looks" },
  how2: { ru: "Загрузите 1–5 чётких селфи", uz: "1–5 ta aniq selfi yuklang", en: "Upload 1–5 clear selfies" },
  how3: { ru: "Оплатите через Payme", uz: "Payme orqali to'lang", en: "Pay with Payme" },
  how4: { ru: "Получите готовую галерею", uz: "Tayyor galereyani oling", en: "Receive your gallery" },
  looks_title: { ru: "Галерея образов", uz: "Obrazlar galereyasi", en: "Gallery of looks" },
  kind_photoshoot: { ru: "Фотосессии", uz: "Fotosessiyalar", en: "Photoshoots" },
  kind_tryon: { ru: "Примерка", uz: "Sinab ko'rish", en: "Try-on" },
  kind_style: { ru: "Стиль одежды", uz: "Kiyim uslubi", en: "Outfit style" },
  prices_title: { ru: "Тарифы", uz: "Tariflar", en: "Pricing" },
  photos: { ru: "фото", uz: "surat", en: "photos" },
  looks_n: { ru: "образов на выбор", uz: "tanlov uchun obraz", en: "looks to choose" },
  choose: { ru: "Выбрать", uz: "Tanlash", en: "Choose" },
  faq_title: { ru: "Вопросы", uz: "Savollar", en: "Questions" },
  sum: { ru: "сум", uz: "so'm", en: "UZS" },
} as const;
export type Key = keyof typeof d;
export const t = (k: Key, l: Lang) => d[k][l];
