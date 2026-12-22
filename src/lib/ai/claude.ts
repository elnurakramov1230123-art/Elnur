import Anthropic from "@anthropic-ai/sdk";
import { requireSecret } from "../secrets";
import { reserve, commit, release } from "../spend";

export const MODEL = "claude-opus-5-5";
// USD per 1M tokens (Opus 5.5 list price, Dec 2026).
const PRICE_IN = 4, PRICE_OUT = 20;

let cached: { key: string; client: Anthropic } | null = null;
export async function claude(): Promise<Anthropic> {
  const key = await requireSecret("anthropic_api_key");
  if (!cached || cached.key !== key) cached = { key, client: new Anthropic({ apiKey: key }) };
  return cached.client;
}

export function costCents(usage: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }) {
  const inTok = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.05;
  const usd = (inTok * PRICE_IN + (usage.output_tokens ?? 0) * PRICE_OUT) / 1_000_000;
  return Math.ceil(usd * 100);
}

/** Wrap every Claude call: reserve an upper-bound estimate, then commit real cost. */
export async function metered<T extends { usage: any }>(ref: string, estimateCents: number, fn: () => Promise<T>): Promise<T> {
  const id = await reserve("llm", estimateCents, ref);
  try {
    const r = await fn();
    await commit(id, costCents(r.usage));
    return r;
  } catch (e) {
    await release(id);
    throw e;
  }
}
