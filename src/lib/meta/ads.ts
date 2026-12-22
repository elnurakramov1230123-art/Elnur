import { graph } from "./graph";
import { getSecret, requireSecret } from "../secrets";
import { q, one } from "../db";
import { remaining, recordActual, SpendBlocked } from "../spend";
import { isKilled, getSetting } from "../settings";
import { audit } from "../audit";
import { config } from "../config";

// Autonomous ads, hard-limited in code:
//  - everything is created PAUSED;
//  - activation requires an owner-approved ads budget, commercial mode, no kill switch,
//    and headroom of 1.75× the daily budgets (Meta may overspend a daily budget by up to 75% on a given day);
//  - the director syncs real spend hourly and pauses everything when limits are reached or stats are stale.

export const OVERSPEND_FACTOR = 1.75;

async function act() {
  const id = await requireSecret("meta_ad_account_id");
  return id.startsWith("act_") ? id : `act_${id}`;
}

export async function verifyAccount() {
  const a = await graph<{ currency: string; account_status: number; name: string }>(await act(), { params: { fields: "name,currency,account_status" } });
  if (a.currency !== "USD") throw new Error(`ad account currency is ${a.currency}; limits are tracked in USD — use a USD ad account`);
  return a;
}

export type CreativeInput = { format: "image" | "story"; headline: string; body: string; imageBytes: Buffer };

export async function createPausedCampaign(input: { hypothesis: string; lang: "ru" | "uz"; dailyBudgetCents: number; creatives: CreativeInput[] }) {
  if (input.dailyBudgetCents < 100) throw new Error("daily budget must be ≥ $1");
  const account = await act();
  const pageId = await requireSecret("meta_page_id");
  const igId = await getSecret("instagram_user_id");
  const row = await one<{ id: string }>(
    `INSERT INTO ad_campaigns(hypothesis, lang, daily_budget_cents, status) VALUES ($1,$2,$3,'draft') RETURNING id`,
    [input.hypothesis, input.lang, input.dailyBudgetCents],
  );
  const ourId = row!.id;
  const name = `NUR ${input.lang.toUpperCase()} · ${input.hypothesis.slice(0, 60)} · ${ourId.slice(0, 8)}`;
  const campaign = await graph<{ id: string }>(`${account}/campaigns`, {
    method: "POST",
    params: { name, objective: "OUTCOME_TRAFFIC", status: "PAUSED", special_ad_categories: [], is_adset_budget_sharing_enabled: false },
  });
  const adset = await graph<{ id: string }>(`${account}/adsets`, {
    method: "POST",
    params: {
      name,
      campaign_id: campaign.id,
      daily_budget: input.dailyBudgetCents,
      billing_event: "IMPRESSIONS",
      optimization_goal: "LINK_CLICKS",
      bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      // Allowed, non-sensitive targeting only: location, adult age, gender, language-neutral.
      targeting: { geo_locations: { countries: ["UZ"] }, age_min: 18, genders: [2], publisher_platforms: ["instagram", "facebook"] },
      status: "PAUSED",
    },
  });
  await q(`UPDATE ad_campaigns SET meta_campaign_id=$2, meta_adset_id=$3, status='paused', updated_at=now() WHERE id=$1`, [ourId, campaign.id, adset.id]);
  const link = `${config().APP_URL}/?utm_source=meta&utm_campaign=${ourId}&lang=${input.lang}`;
  for (const c of input.creatives) {
    const form = new FormData();
    form.append("filename", new Blob([new Uint8Array(c.imageBytes)], { type: "image/jpeg" }), "creative.jpg");
    const up = await graph<{ images: Record<string, { hash: string }> }>(`${account}/adimages`, { method: "POST", form });
    const hash = Object.values(up.images)[0].hash;
    const creative = await graph<{ id: string }>(`${account}/adcreatives`, {
      method: "POST",
      params: {
        name: `${name} · ${c.format}`,
        object_story_spec: { page_id: pageId, ...(igId ? { instagram_user_id: igId } : {}), link_data: { image_hash: hash, link, message: c.body, name: c.headline, call_to_action: { type: "LEARN_MORE", value: { link } } } },
      },
    });
    const ad = await graph<{ id: string }>(`${account}/ads`, { method: "POST", params: { name: `${name} · ${c.format}`, adset_id: adset.id, creative: { creative_id: creative.id }, status: "PAUSED" } });
    await q(`INSERT INTO ad_creatives(campaign_id, format, lang, headline, body, meta_ad_id, review_status) VALUES ($1,$2,$3,$4,$5,$6,'approved')`, [ourId, c.format, input.lang, c.headline, c.body, ad.id]);
  }
  await audit("agent:ads", "ads.campaign_created_paused", ourId, { meta_campaign_id: campaign.id, daily_budget_cents: input.dailyBudgetCents });
  return ourId;
}

/** Server-side gate. Throws SpendBlocked if activating would risk exceeding limits. */
export async function canActivate(campaignId: string) {
  if (await isKilled()) throw new SpendBlocked("ads", "kill switch is on");
  if ((await getSetting<boolean>("commercial_mode")) !== true) throw new SpendBlocked("ads", "commercial mode not enabled by owner");
  const c = await one<{ daily_budget_cents: string; status: string }>(`SELECT daily_budget_cents, status FROM ad_campaigns WHERE id=$1`, [campaignId]);
  if (!c) throw new Error("campaign not found");
  const active = await one<{ s: string }>(`SELECT COALESCE(SUM(daily_budget_cents),0) s FROM ad_campaigns WHERE status='active' AND id<>$1`, [campaignId]);
  const need = Math.ceil((Number(active!.s) + Number(c.daily_budget_cents)) * OVERSPEND_FACTOR);
  const r = await remaining("ads");
  if (!r.approved) throw new SpendBlocked("ads", "budget not approved by owner");
  if (need > r.day) throw new SpendBlocked("ads", `daily headroom ${r.day}¢ < required ${need}¢`);
  if (need > r.month) throw new SpendBlocked("ads", "monthly headroom");
  if (need > r.total) throw new SpendBlocked("ads", "test/total budget headroom");
  return true;
}

export async function activate(campaignId: string, actor: string) {
  const c = await one<{ meta_campaign_id: string; meta_adset_id: string; status: string }>(`SELECT * FROM ad_campaigns WHERE id=$1`, [campaignId]);
  if (!c?.meta_campaign_id) throw new Error("campaign not on Meta");
  if (c.status === "active") return; // repeat-launch protection
  if (c.status === "stopped") throw new Error("stopped campaigns are not relaunched");
  await canActivate(campaignId);
  await graph(c.meta_adset_id, { method: "POST", params: { status: "ACTIVE" } });
  await graph(c.meta_campaign_id, { method: "POST", params: { status: "ACTIVE" } });
  await q(`UPDATE ad_campaigns SET status='active', updated_at=now() WHERE id=$1`, [campaignId]);
  await audit(actor, "ads.activate", campaignId);
}

export async function pause(campaignId: string, reason: string, actor: string, final = false) {
  const c = await one<{ meta_campaign_id: string | null }>(`SELECT meta_campaign_id FROM ad_campaigns WHERE id=$1`, [campaignId]);
  if (c?.meta_campaign_id) await graph(c.meta_campaign_id, { method: "POST", params: { status: "PAUSED" } });
  await q(`UPDATE ad_campaigns SET status=$2, stop_reason=$3, updated_at=now() WHERE id=$1`, [campaignId, final ? "stopped" : "paused", reason]);
  await audit(actor, final ? "ads.stop" : "ads.pause", campaignId, { reason });
}

export async function pauseAll(reason: string, actor: string) {
  const active = await q<{ id: string }>(`SELECT id FROM ad_campaigns WHERE status='active'`);
  const errors: string[] = [];
  for (const c of active) {
    try {
      await pause(c.id, reason, actor);
    } catch (e: any) {
      errors.push(`${c.id}: ${e.message}`);
    }
  }
  return { paused: active.length - errors.length, errors };
}

/** Pull real spend from Meta, mirror it into the spend ledger. */
export async function syncInsights() {
  const rows = await q<{ id: string; meta_campaign_id: string }>(`SELECT id, meta_campaign_id FROM ad_campaigns WHERE meta_campaign_id IS NOT NULL AND status IN ('active','paused')`);
  for (const r of rows) {
    const ins = await graph<{ data: { date_start: string; spend: string; impressions: string; clicks: string }[] }>(`${r.meta_campaign_id}/insights`, {
      params: { fields: "spend,impressions,clicks", time_increment: "1", date_preset: "last_7d" },
    });
    for (const d of ins.data ?? []) {
      const cents = Math.round(Number(d.spend) * 100);
      await q(
        `INSERT INTO ad_insights(campaign_id, day, spend_cents, impressions, clicks, fetched_at) VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (campaign_id, day) DO UPDATE SET spend_cents=EXCLUDED.spend_cents, impressions=EXCLUDED.impressions, clicks=EXCLUDED.clicks, fetched_at=now()`,
        [r.id, d.date_start, cents, Number(d.impressions), Number(d.clicks)],
      );
      await recordActual("ads", cents, `campaign:${r.id}`, `meta:${r.id}:${d.date_start}`);
    }
    await q(`UPDATE ad_insights SET fetched_at=now() WHERE campaign_id=$1`, [r.id]);
  }
  return rows.length;
}
