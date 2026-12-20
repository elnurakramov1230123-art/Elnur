import type { Metadata, Viewport } from "next";
// Self-hosted fonts (no third-party font requests): Cyrillic + Latin subsets.
import "@fontsource/cormorant-garamond/cyrillic-400.css";
import "@fontsource/cormorant-garamond/cyrillic-500.css";
import "@fontsource/cormorant-garamond/latin-400.css";
import "@fontsource/cormorant-garamond/latin-500.css";
import "@fontsource/manrope/cyrillic-400.css";
import "@fontsource/manrope/cyrillic-600.css";
import "@fontsource/manrope/latin-400.css";
import "@fontsource/manrope/latin-600.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "NUR Beauty AI — ИИ-фотосессии и примерка образов",
  description: "Профессиональные ИИ-фотосессии, примерка причёсок, цвета волос и макияжа по вашим фото. Узбекистан.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f8f4ef" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>{children}</body>
    </html>
  );
}
