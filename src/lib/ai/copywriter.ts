import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { claude, metered, MODEL } from "./claude";

// Ad and content copy drafts. Rules are in the prompt AND checked in code below.
export const HYPOTHESES = [
  "Профессиональная фотосессия онлайн",
  "Примерка нового цвета волос",
  "Элегантные деловые портреты",
  "Виртуальный подбор образа",
  "Фотосессия к празднику",
];

const Copy = z.object({ variants: z.array(z.object({ format: z.enum(["image", "story", "carousel", "video_9x16"]), headline: z.string(), body: z.string(), visual_brief: z.string() })) });

const BANNED = [/похуде/i, /недостат/i, /некрасив/i, /гарант/i, /100\s?%/, /только сегодня/i, /осталось \d/i, /последний шанс/i, /идеальн\w* (лицо|кожа|фигур)/i];
export function violatesPolicy(text: string) {
  return BANNED.some((r) => r.test(text));
}

export async function draftAdCopy(hypothesis: string, lang: "ru" | "uz") {
  const c = await claude();
  const r = await metered("copy:ads", 20, () =>
    c.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(Copy) },
      messages: [
        {
          role: "user",
          content: `Write 4 Meta ad variants (formats: image, story, carousel, video_9x16) for NUR Beauty AI, an online AI photoshoot and virtual try-on service in Uzbekistan for adult women. Hypothesis: "${hypothesis}". Language: ${lang === "uz" ? "Uzbek (Latin script)" : "Russian"}.
Rules (Meta advertising standards + brand): no negative self-perception or body-shaming, no claims about personal attributes ("you have..."), no false urgency or fake scarcity, no guarantees, no invented reviews or numbers, no before/after promises of physical change. Say plainly the images are AI-generated. Headline ≤ 40 chars, body ≤ 125 chars. visual_brief: describe an original creative (in English) using a fictional AI model, not a real customer.`,
        },
      ],
    }),
  );
  return (r.parsed_output?.variants ?? []).filter((v) => !violatesPolicy(v.headline + " " + v.body));
}
