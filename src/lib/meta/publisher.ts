import fs from "node:fs";
import path from "node:path";
import { q, one } from "../db";
import { config } from "../config";
import { audit } from "../audit";
import { getSetting, isKilled } from "../settings";
import { getSecret } from "../secrets";
import { redis, enqueueNotify } from "../queue";
import { graph, GraphError } from "./graph";

// Instagram autopublisher. Posts live in content_posts; new ones also come from
// content/instagram/queue.json in the repo. Runs from the worker every 10 minutes
// and from /api/cron/instagram (an hourly GitHub Actions ping, which also wakes the
// free Render server). Publishing is resumable: a video container that is still
// processing is picked up again on the next run.

export const MAX_ATTEMPTS = 3;
export const MAX_PER_DAY = 3;
export const MIN_GAP_HOURS = 4;
const LOCK_KEY = "lock:ig-publisher";

type Post = {
  id: string;
  slug: string | null;
  kind: "post" | "reel" | "story" | "carousel";
  caption: string;
  asset_url: string | null;
  title: string | null;
  container_id: string | null;
  attempts: number;
};

let sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Tests only. */
export function setPublisherSleep(f: (ms: number) => Promise<void>) {
  sleep = f;
}

export function mediaUrl(asset: string) {
  if (/^https:\/\//.test(asset)) return asset;
  if (asset.startsWith("/")) return config().APP_URL.replace(/\/$/, "") + asset;
  throw new Error(`media must be https or /path: ${asset}`);
}

/** Adds queue.json entries whose slug is not in the database yet. Returns how many were added. */
export async function syncQueueFile(file = path.resolve("content/instagram/queue.json")): Promise<number> {
  if (!fs.existsSync(file)) return 0;
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  let added = 0;
  for (const p of doc.posts ?? []) {
    if (!p.slug || !p.caption || !p.media || !["reel", "post"].includes(p.kind)) continue;
    const r = await q(
      `INSERT INTO content_posts(slug, kind, lang, caption, asset_url, title, scheduled_for, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'approved') ON CONFLICT (slug) DO NOTHING RETURNING id`,
      [p.slug, p.kind, p.lang ?? "ru+uz", p.caption, p.media, p.title ?? null, p.at ? new Date(p.at) : new Date()],
    );
    added += r.length;
  }
  if (added) await audit("agent:publisher", "content.synced", null, { added });
  return added;
}

async function withLock<T>(fn: () => Promise<T>): Promise<T | { busy: true }> {
  const token = Math.random().toString(36).slice(2);
  const ok = await redis().set(LOCK_KEY, token, "PX", 6 * 60_000, "NX");
  if (!ok) return { busy: true };
  try {
    return await fn();
  } finally {
    if ((await redis().get(LOCK_KEY)) === token) await redis().del(LOCK_KEY);
  }
}

async function igUserId() {
  const id = await getSecret("instagram_user_id");
  if (!id) throw new Error("instagram_user_id is not set in the setup wizard");
  return id;
}

async function createContainer(ig: string, p: Post) {
  const url = mediaUrl(p.asset_url ?? "");
  const params: Record<string, string> =
    p.kind === "reel" ? { media_type: "REELS", video_url: url, caption: p.caption, share_to_feed: "true" } : { image_url: url, caption: p.caption };
  const r = await graph<{ id: string }>(`${ig}/media`, { method: "POST", params });
  await q(`UPDATE content_posts SET status='publishing', container_id=$2, updated_at=now() WHERE id=$1`, [p.id, r.id]);
  return r.id;
}

/** Waits for the container, then publishes it. Returns false if it is still processing. */
async function finish(ig: string, p: Post, container: string, maxWaitMs: number): Promise<boolean> {
  const until = Date.now() + maxWaitMs;
  for (;;) {
    const s = await graph<{ status_code?: string; status?: string }>(container, { params: { fields: "status_code,status" } });
    if (s.status_code === "FINISHED" || s.status_code === "PUBLISHED") break;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error(`container ${s.status_code}: ${s.status ?? ""}`);
    if (Date.now() >= until) return false;
    await sleep(10_000);
  }
  const pub = await graph<{ id: string }>(`${ig}/media_publish`, { method: "POST", params: { creation_id: container } });
  let permalink: string | null = null;
  try {
    permalink = (await graph<{ permalink?: string }>(pub.id, { params: { fields: "permalink" } })).permalink ?? null;
  } catch {}
  await q(
    `UPDATE content_posts SET status='published', ig_media_id=$2, permalink=$3, published_at=now(), error=NULL, updated_at=now() WHERE id=$1`,
    [p.id, pub.id, permalink],
  );
  await audit("agent:publisher", "content.published", p.id, { slug: p.slug, media: pub.id, permalink });
  return true;
}

async function failed(p: Post, e: unknown) {
  const msg = (e instanceof GraphError ? `${e.message} ${JSON.stringify(e.body ?? "")}` : String((e as Error)?.message ?? e)).slice(0, 1000);
  // Expired or revoked token (Graph error 190): not the post's fault. Keep it queued,
  // retry hourly, and tell the owner at most once a day.
  if (e instanceof GraphError && (e.body as any)?.code === 190) {
    await q(`UPDATE content_posts SET status='approved', error=$2, container_id=NULL, next_try_at=now() + interval '1 hour', updated_at=now() WHERE id=$1`, [p.id, msg]);
    if (await redis().set("alert:ig-token", "1", "EX", 86_400, "NX"))
      await enqueueNotify("owner_alert", { text: "Instagram: ключ доступа Meta больше не действует (Facebook сбросил сессию). Публикации ждут в очереди, пока ключ не обновят в «Мастере подключения»." });
    await audit("agent:publisher", "content.token_invalid", p.id, { slug: p.slug });
    return;
  }
  const attempts = p.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await q(`UPDATE content_posts SET status='failed', attempts=$2, error=$3, container_id=NULL, updated_at=now() WHERE id=$1`, [p.id, attempts, msg]);
    await enqueueNotify("owner_alert", { text: `Instagram: не удалось опубликовать «${p.title ?? p.slug ?? p.id}» после ${attempts} попыток. Ошибка: ${msg.slice(0, 300)}` });
  } else {
    await q(
      `UPDATE content_posts SET status='approved', attempts=$2::int, error=$3, container_id=NULL, next_try_at=now() + ($2::int * interval '30 minutes'), updated_at=now() WHERE id=$1`,
      [p.id, attempts, msg],
    );
  }
  await audit("agent:publisher", "content.failed", p.id, { slug: p.slug, attempts, error: msg });
}

export type PublishResult = { skipped?: string; busy?: true; synced?: number; published: string[]; processing: string[]; failed: string[] };

export async function runPublisher(opts: { maxWaitMs?: number } = {}): Promise<PublishResult> {
  const maxWaitMs = opts.maxWaitMs ?? 90_000;
  const out: PublishResult = { published: [], processing: [], failed: [] };
  out.synced = await syncQueueFile().catch((e) => (console.error("[publisher] queue.json:", e.message), 0));
  if (await isKilled()) return { ...out, skipped: "kill_switch" };
  if ((await getSetting<boolean>("autopublish_instagram")) !== true) return { ...out, skipped: "autopublish_off" };
  if (!(await getSecret("meta_access_token"))) return { ...out, skipped: "meta_not_configured" };

  const r = await withLock(async () => {
    const ig = await igUserId();
    const label = (p: Post) => p.slug ?? p.id;
    const step = async (p: Post, container: string) => {
      try {
        (await finish(ig, p, container, maxWaitMs)) ? out.published.push(label(p)) : out.processing.push(label(p));
      } catch (e) {
        await failed(p, e);
        out.failed.push(label(p));
      }
    };

    // 1) containers created on an earlier run
    for (const p of await q<Post>(`SELECT * FROM content_posts WHERE status='publishing' AND container_id IS NOT NULL ORDER BY scheduled_for`)) await step(p, p.container_id!);
    // A run that crashed between claim and container creation.
    await q(`UPDATE content_posts SET status='approved', updated_at=now() WHERE status='publishing' AND container_id IS NULL AND updated_at < now() - interval '10 minutes'`);

    // 2) at most one new post per run, spaced out and capped per day
    const recent = await one<{ n: string; last: Date | null }>(
      `SELECT count(*) FILTER (WHERE published_at > now() - interval '24 hours') AS n, max(published_at) AS last FROM content_posts WHERE status='published'`,
    );
    if (Number(recent?.n ?? 0) >= MAX_PER_DAY) return;
    if (recent?.last && Date.now() - new Date(recent.last).getTime() < MIN_GAP_HOURS * 3600_000) return;
    if (out.processing.length) return;
    const p = await one<Post>(
      `UPDATE content_posts SET status='publishing', updated_at=now()
       WHERE id = (SELECT id FROM content_posts WHERE status='approved' AND scheduled_for <= now() AND (next_try_at IS NULL OR next_try_at <= now())
                   ORDER BY scheduled_for LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
    );
    if (!p) return;
    try {
      const c = await createContainer(ig, p);
      await step(p, c);
    } catch (e) {
      await failed(p, e);
      out.failed.push(label(p));
    }
  });
  return r && "busy" in r ? { ...out, busy: true } : out;
}

/** Checks that the saved token may publish (needs instagram_content_publish). Returns no secrets. */
export async function checkPublishAccess(): Promise<{ ok: boolean; quota_usage?: number; error?: string }> {
  try {
    const ig = await igUserId();
    const r = await graph<{ data?: { quota_usage?: number }[] }>(`${ig}/content_publishing_limit`, { params: { fields: "quota_usage,config" } });
    return { ok: true, quota_usage: r.data?.[0]?.quota_usage };
  } catch (e) {
    return { ok: false, error: String((e as Error).message).slice(0, 200) };
  }
}
