import fs from "node:fs";
import path from "node:path";
import { listStyles, styleTitle } from "./catalog";
import type { Lang } from "./i18n";

// Example images for each look live in public/looks/<code>.jpg. Only images the
// business owns or has explicit marketing consent for may be placed there.
export async function looksFor(lang: Lang) {
  const dir = path.join(process.cwd(), "public", "looks");
  return (await listStyles()).map((s) => {
    const f = ["jpg", "webp", "png"].map((e) => `${s.code}.${e}`).find((n) => fs.existsSync(path.join(dir, n)));
    return { code: s.code, kind: s.kind, title: styleTitle(s, lang), image: f ? `/looks/${f}` : null };
  });
}
