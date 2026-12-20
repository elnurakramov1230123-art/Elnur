import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { resetDb, teardown, approve, JPEG } from "./helpers";
import { setGraphFetch } from "../src/lib/meta/graph";
import { createPausedCampaign, activate, canActivate, pause } from "../src/lib/meta/ads";
import { guardAds } from "../src/lib/agents/director";
import { setSecret } from "../src/lib/secrets";
import { setSetting } from "../src/lib/settings";
import { q, one } from "../src/lib/db";
import { SpendBlocked } from "../src/lib/spend";

// Fake Meta Graph API: records calls, never touches the real ad account.
type Call = { url: string; method: string; body: string };
const calls: Call[] = [];
let seq = 0;
let spendToday = "0";
let insightsFail = false;
setGraphFetch(async (input: any, init: any) => {
  const url = String(input);
  const body = init?.body instanceof URLSearchParams ? init.body.toString() : "";
  calls.push({ url, method: init?.method ?? "GET", body });
  let res: any = { id: `m${++seq}` };
  if (url.includes("/adimages")) res = { images: { "creative.jpg": { hash: "h1" } } };
  if (url.includes("/insights")) {
    if (insightsFail) return new Response(JSON.stringify({ error: { message: "timeout" } }), { status: 500 });
    res = { data: [{ date_start: new Date().toISOString().slice(0, 10), spend: spendToday, impressions: "1000", clicks: "20" }] };
  }
  return new Response(JSON.stringify(res), { status: 200 });
});

const newCampaign = (daily = 500) =>
  createPausedCampaign({ hypothesis: "Профессиональная фотосессия онлайн", lang: "ru", dailyBudgetCents: daily, creatives: [{ format: "image", headline: "ИИ-фотосессия", body: "Портреты по вашим селфи. Изображения создаются ИИ.", imageBytes: JPEG }] });

beforeAll(async () => {
  await resetDb();
  await setSecret("meta_access_token", "tok", "test");
  await setSecret("meta_ad_account_id", "123", "test");
  await setSecret("meta_page_id", "456", "test");
});
afterAll(teardown);
beforeEach(async () => {
  calls.length = 0;
  spendToday = "0";
  insightsFail = false;
  await setSetting("kill_switch", false, "test");
  await setSetting("commercial_mode", false, "test");
  await q(`UPDATE ad_campaigns SET status='stopped'`);
  await q(`DELETE FROM spend_ledger`);
  await q(`UPDATE spend_limits SET approved_at=NULL, daily_cents=0, monthly_cents=0, total_cents=0`);
});

describe("autonomous ads with hard limits", () => {
  it("creates the test campaign, ad set and ad all PAUSED", async () => {
    const id = await newCampaign();
    const writes = calls.filter((c) => c.method === "POST" && !c.url.includes("adimages") && !c.url.includes("adcreatives"));
    expect(writes.length).toBe(3);
    for (const w of writes) expect(new URLSearchParams(w.body).get("status")).toBe("PAUSED");
    const adset = new URLSearchParams(calls.find((c) => c.url.includes("/adsets"))!.body);
    expect(JSON.parse(adset.get("targeting")!)).toMatchObject({ age_min: 18, geo_locations: { countries: ["UZ"] } });
    expect((await one(`SELECT status FROM ad_campaigns WHERE id=$1`, [id]))!.status).toBe("paused");
  });

  it("cannot be activated without owner-approved budget and commercial mode", async () => {
    const id = await newCampaign();
    await expect(activate(id, "agent:ads")).rejects.toBeInstanceOf(SpendBlocked);
    await setSetting("commercial_mode", true, "test");
    await expect(activate(id, "agent:ads")).rejects.toThrow(/not approved/);
    await approve("ads", 500, 5000, 5000); // $5/day < 1.75 × $5
    await expect(canActivate(id)).rejects.toThrow(/headroom/);
    await approve("ads", 1000, 5000, 5000);
    await activate(id, "agent:ads");
    expect((await one(`SELECT status FROM ad_campaigns WHERE id=$1`, [id]))!.status).toBe("active");
    const n = calls.length;
    await activate(id, "agent:ads"); // repeat-launch protection: no new API calls
    expect(calls.length).toBe(n);
  });

  it("budget exhaustion: director syncs real spend and pauses everything", async () => {
    await setSetting("commercial_mode", true, "test");
    await approve("ads", 1000, 5000, 5000);
    const id = await newCampaign();
    await activate(id, "agent:ads");
    spendToday = "9.50"; // Meta reports $9.50 spent today
    expect(await guardAds()).toBe("paused_budget");
    expect((await one(`SELECT status FROM ad_campaigns WHERE id=$1`, [id]))!.status).toBe("paused");
    expect(Number((await one(`SELECT SUM(amount_cents) s FROM spend_ledger WHERE category='ads'`))!.s)).toBe(950);
  });

  it("stale statistics stop spending", async () => {
    await setSetting("commercial_mode", true, "test");
    await approve("ads", 1000, 5000, 5000);
    const id = await newCampaign();
    await activate(id, "agent:ads");
    insightsFail = true;
    expect(await guardAds()).toBe("paused_stale");
    expect((await one(`SELECT status FROM ad_campaigns WHERE id=$1`, [id]))!.status).toBe("paused");
  });

  it("kill switch pauses all active campaigns", async () => {
    await setSetting("commercial_mode", true, "test");
    await approve("ads", 1000, 5000, 5000);
    const id = await newCampaign();
    await activate(id, "agent:ads");
    await setSetting("kill_switch", true, "test");
    expect(await guardAds()).toBe("killed");
    expect((await one(`SELECT status FROM ad_campaigns WHERE id=$1`, [id]))!.status).toBe("paused");
  });

  it("stopped campaigns are never relaunched; unprofitable ones are stopped", async () => {
    await setSetting("commercial_mode", true, "test");
    await approve("ads", 2000, 9000, 9000);
    const id = await newCampaign(500);
    await activate(id, "agent:ads");
    spendToday = "46.00"; // > 3 × $15 with zero paid orders
    await q(`UPDATE spend_limits SET daily_cents=9000 WHERE category='ads'`);
    await guardAds();
    expect(await one(`SELECT status, stop_reason FROM ad_campaigns WHERE id=$1`, [id])).toMatchObject({ status: "stopped" });
    await expect(activate(id, "agent:ads")).rejects.toThrow(/not relaunched/);
    await pause(id, "owner", "admin:test");
  });
});
