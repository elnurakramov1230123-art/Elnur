import { getSecret } from "../secrets";
import { q, one, tx } from "../db";
import { getOrder, transition, Order } from "../orders";
import { getTariff, listStyles, Style } from "../catalog";
import { readOrderFile, saveOrderFile } from "../storage";
import { reserve, commit, release, SpendBlocked } from "../spend";
import { imageProvider, ProviderError } from "./provider";
import { checkResult } from "../ai/vision";
import { audit } from "../audit";
import { escalate } from "../escalations";
import { enqueueNotify } from "../queue";
import { isKilled } from "../settings";

export const MAX_ATTEMPTS_PER_IMAGE = 3;

export function planSlots(photos: number, styleCodes: string[]): string[] {
  const slots: string[] = [];
  for (let i = 0; i < photos; i++) slots.push(styleCodes[i % styleCodes.length]);
  return slots;
}

export function buildPrompt(style: Style, variant: number) {
  return [
    "Create a photorealistic professional photograph of the SAME woman shown in the reference photo(s).",
    "Preserve her identity exactly: facial structure, eye shape and colour, nose, lips, skin tone, natural skin texture, age and body proportions. Do not beautify into a different person, do not slim or reshape the face or body.",
    `Scene and styling: ${style.prompt}.`,
    `Variation ${variant + 1}: vary pose and camera angle slightly while keeping a natural, flattering, realistic look.`,
    "Natural anatomy (five fingers per hand, symmetrical eyes, natural teeth), no text, no watermark, no logos, tasteful and modest.",
  ].join(" ");
}

type Outcome = { status: "delivered" | "qa_failed" | "blocked" | "skipped"; made: number; failed: number };

export async function runGeneration(orderId: string): Promise<Outcome> {
  if (await isKilled()) return { status: "blocked", made: 0, failed: 0 };
  const o0 = await getOrder(orderId);
  if (!o0) throw new Error("order not found");
  if (!["paid", "qa_failed", "generating"].includes(o0.status)) return { status: "skipped", made: 0, failed: 0 };
  // Without the image or QA keys the order stays "paid" (nothing is lost); the director
  // re-queues it every hour, so it starts by itself once the owner adds the keys.
  // Claude only does the automatic quality check. Without it the owner checks the photos
  // in Telegram before the client gets them, so only the image key is required.
  const autoQa = !!(await getSecret("anthropic_api_key"));
  const missing = [(await getSecret("imagegen_api_key")) ? null : "fal.ai"].filter(Boolean);
  if (missing.length) {
    if (o0.status !== "paid") await tx((c) => transition(c, orderId, "paid", "agent:photographer", { waiting_for: missing }));
    const seen = await one(`SELECT 1 FROM escalations WHERE kind='keys_missing' AND order_id=$1`, [orderId]);
    if (!seen) await escalate("keys_missing", orderId, `Заказ №${o0.number} оплачен, но генерация ещё не подключена (нет ключа: ${missing.join(", ")}). Фото начнут делаться сами, как только вы добавите ключ в Настройках. Либо сделайте фото вручную.`);
    return { status: "blocked", made: 0, failed: 0 };
  }
  const order = await tx((c) => transition(c, orderId, "generating", "agent:photographer"));
  const run = Number((await one<{ attempts: number }>(`UPDATE orders SET attempts=attempts+1 WHERE id=$1 RETURNING attempts`, [orderId]))!.attempts);

  const tariff = (await getTariff(order.tariff_code))!;
  const styles = new Map((await listStyles()).map((s) => [s.code, s]));
  const slots = planSlots(tariff.photos, order.style_codes);

  const srcRows = await q<{ id: string }>(`SELECT id FROM order_files WHERE order_id=$1 AND role='source' AND deleted_at IS NULL ORDER BY created_at LIMIT 3`, [orderId]);
  const sources = (await Promise.all(srcRows.map((r) => readOrderFile(orderId, r.id)))).filter(Boolean) as { data: Buffer; mime: string }[];
  if (sources.length === 0) {
    await tx((c) => transition(c, orderId, "qa_failed", "agent:photographer", { reason: "no source photos" }));
    await escalate("generation", orderId, "Нет исходных фото для оплаченного заказа");
    return { status: "qa_failed", made: 0, failed: slots.length };
  }

  // Slots already fulfilled in an earlier run (idempotent retries).
  const done = new Set((await q<{ slot: number }>(`SELECT (qa->>'slot')::int AS slot FROM order_files WHERE order_id=$1 AND role='result' AND deleted_at IS NULL`, [orderId])).map((r) => r.slot));
  const provider = imageProvider();
  const unitCost = await provider.costPerImageCents();
  let made = done.size, failed = 0;

  for (let slot = 0; slot < slots.length; slot++) {
    if (done.has(slot)) continue;
    const style = styles.get(slots[slot])!;
    let ok = false;
    for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_IMAGE && !ok; attempt++) {
      let ledger: string;
      try {
        ledger = await reserve("generation", unitCost, `order:${orderId}`, `gen:${orderId}:${slot}:${attempt}:${run}`, { slot, attempt });
      } catch (e) {
        if (e instanceof SpendBlocked) {
          await tx((c) => transition(c, orderId, "paid", "agent:photographer", { blocked: e.reason }));
          await escalate("budget", orderId, `Генерация остановлена лимитом расходов: ${e.reason}`);
          return { status: "blocked", made, failed };
        }
        throw e;
      }
      let gen;
      try {
        gen = await provider.generate({ prompt: buildPrompt(style, slot + attempt), images: sources, numImages: 1 });
        await commit(ledger, unitCost);
        await q(`INSERT INTO order_costs(order_id, category, amount_cents) VALUES ($1,'generation',$2)`, [orderId, unitCost]);
      } catch (e) {
        await release(ledger);
        if (e instanceof ProviderError && e.retryable) throw e; // let the queue back off and retry the job
        await audit("agent:photographer", "generation.error", orderId, { slot, attempt, error: String(e) });
        continue;
      }
      const out = gen.images[0];
      const verdict = autoQa
        ? await checkResult(orderId, sources[0], out, style.title_en)
        : { pass: true, same_person_likely: true, anatomy_ok: true, face_artifacts: false, realism_score: 0, notes: "owner review (no auto QA)" };
      await audit("agent:photographer", "generation.qa", orderId, { slot, attempt, pass: verdict.pass, score: verdict.realism_score, notes: verdict.notes });
      if (verdict.pass) {
        const saved = await saveOrderFile(orderId, "result", out.data, style.code);
        await q(`UPDATE order_files SET qa=$2 WHERE id=$1`, [saved.id, JSON.stringify({ ...verdict, slot, attempt })]);
        ok = true;
        made++;
      }
    }
    if (!ok) failed++;
  }

  if (failed === 0 && !autoQa) {
    // Owner approves in Telegram (qaok/qano buttons) before anything reaches the client.
    await tx((c) => transition(c, orderId, "qa_failed", "agent:photographer", { made, review: "owner" }));
    await enqueueNotify("owner_review", { orderId }, `review-${orderId}-${run}`);
    return { status: "qa_failed", made, failed };
  }
  if (failed === 0) {
    await tx((c) => transition(c, orderId, "delivered", "agent:photographer", { made }));
    await enqueueNotify("order_ready", { orderId }, `ready-${orderId}-${run}`);
    return { status: "delivered", made, failed };
  }
  await tx((c) => transition(c, orderId, "qa_failed", "agent:photographer", { made, failed }));
  await q(`UPDATE orders SET error=$2 WHERE id=$1`, [orderId, `${failed} of ${slots.length} images failed QA`]);
  if (run >= 2) await escalate("generation", orderId, `${failed} из ${slots.length} фото не прошли проверку качества после повторов`);
  await enqueueNotify("order_delayed", { orderId }, `delayed-${orderId}-${run}`);
  return { status: "qa_failed", made, failed };
}

export async function resultFiles(order: Pick<Order, "id">) {
  return q<{ id: string; style_code: string; mime: string }>(
    `SELECT id, style_code, mime FROM order_files WHERE order_id=$1 AND role='result' AND deleted_at IS NULL ORDER BY created_at`,
    [order.id],
  );
}
