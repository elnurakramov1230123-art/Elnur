import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { claude, metered, MODEL } from "./claude";

// Claude is used to *inspect* photos (input quality and output QA), never to
// generate them.

const SourceCheck = z.object({
  usable: z.boolean(),
  single_adult_face_visible: z.boolean(),
  issues: z.array(z.enum(["blurry", "too_dark", "face_covered", "multiple_people", "no_person", "looks_underage", "too_small", "heavy_filter", "other"])),
  advice_ru: z.string(),
});
export type SourceCheckResult = z.infer<typeof SourceCheck>;

const ResultCheck = z.object({
  pass: z.boolean(),
  same_person_likely: z.boolean(),
  anatomy_ok: z.boolean(),
  face_artifacts: z.boolean(),
  realism_score: z.number(),
  notes: z.string(),
});
export type ResultCheckResult = z.infer<typeof ResultCheck>;

const img = (data: Buffer, mime: string) => ({ type: "image" as const, source: { type: "base64" as const, media_type: mime as "image/jpeg", data: data.toString("base64") } });

export async function checkSourcePhoto(orderId: string, data: Buffer, mime: string): Promise<SourceCheckResult> {
  const c = await claude();
  const r = await metered(`order:${orderId}:source-check`, 10, () =>
    c.messages.parse({
      model: MODEL,
      max_tokens: 2000,
      output_config: { effort: "low", format: zodOutputFormat(SourceCheck) },
      messages: [
        {
          role: "user",
          content: [
            img(data, mime),
            {
              type: "text",
              text:
                "You check customer photos for an AI portrait studio before processing. Is this photo usable as a reference of one adult woman's face (sharp, well lit, face fully visible, one person, no heavy beauty filter)? " +
                "Flag looks_underage if the person may be under 18. advice_ru: one short friendly sentence in Russian telling the customer how to retake the photo if needed, else empty.",
            },
          ],
        },
      ],
    }),
  );
  if (!r.parsed_output) throw new Error("source check: no structured output");
  return r.parsed_output;
}

export async function checkResult(orderId: string, source: { data: Buffer; mime: string }, result: { data: Buffer; mime: string }, style: string): Promise<ResultCheckResult> {
  const c = await claude();
  const r = await metered(`order:${orderId}:qa`, 10, () =>
    c.messages.parse({
      model: MODEL,
      max_tokens: 2000,
      output_config: { effort: "low", format: zodOutputFormat(ResultCheck) },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Image 1: customer's reference photo." },
            img(source.data, source.mime),
            { type: "text", text: `Image 2: AI-generated portrait, requested style: ${style}.` },
            img(result.data, result.mime),
            {
              type: "text",
              text:
                "Quality-control image 2 for delivery to a paying customer. Fail it if: the face is not recognisably the same person, there are extra/missing fingers or limbs, distorted eyes/teeth/ears, melted textures, unnatural proportions, visible text/watermarks, or plastic over-smoothed skin. " +
                "realism_score 0-10. pass=true only if same_person_likely, anatomy_ok, no face_artifacts and realism_score>=7.",
            },
          ],
        },
      ],
    }),
  );
  if (!r.parsed_output) throw new Error("qa: no structured output");
  const o = r.parsed_output;
  return { ...o, pass: o.pass && o.same_person_likely && o.anatomy_ok && !o.face_artifacts && o.realism_score >= 7 };
}
