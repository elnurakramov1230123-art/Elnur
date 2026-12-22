import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDb, teardown } from "./helpers";
import { q, one } from "../src/lib/db";
import { setSecret } from "../src/lib/secrets";
import { setSetting } from "../src/lib/settings";
import { setGraphFetch } from "../src/lib/meta/graph";
import { runPublisher, setPublisherSleep, syncQueueFile } from "../src/lib/meta/publisher";

type Call = { method: string; path: string; params: Record<string, string> };
let calls: Call[] = [];
let statuses: string[] = [];

function fakeGraph() {
  calls = [];
  setGraphFetch(async (input: any, init: any) => {
    const url = new URL(String(input));
    const params: Record<string, string> = Object.fromEntries(init?.body ? new URLSearchParams(String(init.body)) : url.searchParams);
    const path = url.pathname.replace(/^\/v[\d.]+\//, "");
    calls.push({ method: init?.method ?? "GET", path, params });
    let body: any = {};
    if (path === "1784/media") body = { id: "C1" };
    else if (path === "C1") body = { status_code: statuses.shift() ?? "FINISHED" };
    else if (path === "1784/media_publish") body = { id: "M1" };
    else if (path === "M1") body = { permalink: "https://www.instagram.com/reel/X/" };
    return new Response(JSON.stringify(body), { status: 200 });
  });
}

async function addPost(slug: string, minutesAgo = 5, kind = "reel") {
  await q(`INSERT INTO content_posts(slug, kind, lang, caption, asset_url, scheduled_for, status) VALUES ($1,$2,'ru','Привет','/ig/a.mp4', now() - ($3 * interval '1 minute'),'approved')`, [slug, kind, minutesAgo]);
}

describe("instagram publisher", () => {
  beforeEach(async () => {
    await resetDb();
    await setSecret("meta_access_token", "tok", "test");
    await setSecret("instagram_user_id", "1784", "test");
    await q(`DELETE FROM content_posts`);
    setPublisherSleep(async () => {});
    statuses = [];
    fakeGraph();
  });
  afterAll(teardown);

  it("autopublish is on after the migration and queue.json is synced once", async () => {
    expect((await one(`SELECT value FROM settings WHERE key='autopublish_instagram'`))!.value).toBe(true);
    const n = await syncQueueFile();
    expect(n).toBeGreaterThan(0);
    expect(await syncQueueFile()).toBe(0);
  });

  it("publishes a due reel with a public video URL", async () => {
    await addPost("a");
    const r = await runPublisher({ maxWaitMs: 1000 });
    expect(r.published).toEqual(["a"]);
    const create = calls.find((c) => c.path === "1784/media")!;
    expect(create.params).toMatchObject({ media_type: "REELS", video_url: "https://test.local/ig/a.mp4", caption: "Привет", share_to_feed: "true" });
    expect(calls.find((c) => c.path === "1784/media_publish")!.params.creation_id).toBe("C1");
    const p = await one(`SELECT * FROM content_posts WHERE slug='a'`);
    expect(p).toMatchObject({ status: "published", ig_media_id: "M1", permalink: "https://www.instagram.com/reel/X/" });
  });

  it("does nothing for future posts, when switched off, or under the kill switch", async () => {
    await addPost("future", -60);
    expect((await runPublisher()).published).toEqual([]);
    await addPost("due");
    await setSetting("autopublish_instagram", false, "test");
    expect((await runPublisher()).skipped).toBe("autopublish_off");
    await setSetting("autopublish_instagram", true, "test");
    await setSetting("kill_switch", true, "test");
    expect((await runPublisher()).skipped).toBe("kill_switch");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("resumes a video that is still processing on the next run", async () => {
    await addPost("slow");
    statuses = ["IN_PROGRESS", "IN_PROGRESS"];
    const r1 = await runPublisher({ maxWaitMs: 0 });
    expect(r1.processing).toEqual(["slow"]);
    expect((await one(`SELECT status, container_id FROM content_posts WHERE slug='slow'`))).toMatchObject({ status: "publishing", container_id: "C1" });
    const r2 = await runPublisher({ maxWaitMs: 0 });
    expect(r2.processing).toEqual(["slow"]);
    const r3 = await runPublisher({ maxWaitMs: 0 });
    expect(r3.published).toEqual(["slow"]);
    expect(calls.filter((c) => c.path === "1784/media")).toHaveLength(1);
  });

  it("publishes one post per run and keeps a gap between posts", async () => {
    await addPost("one", 30);
    await addPost("two", 20);
    expect((await runPublisher()).published).toEqual(["one"]);
    expect((await runPublisher()).published).toEqual([]);
    await q(`UPDATE content_posts SET published_at = now() - interval '5 hours' WHERE slug='one'`);
    expect((await runPublisher()).published).toEqual(["two"]);
  });

  it("retries a failed container, then marks it failed", async () => {
    await addPost("bad");
    statuses = ["ERROR", "ERROR", "ERROR"];
    expect((await runPublisher()).failed).toEqual(["bad"]);
    let p = await one(`SELECT * FROM content_posts WHERE slug='bad'`);
    expect(p).toMatchObject({ status: "approved", attempts: 1 });
    for (let i = 0; i < 2; i++) {
      await q(`UPDATE content_posts SET next_try_at = now() - interval '1 minute' WHERE slug='bad'`);
      await runPublisher();
    }
    p = await one(`SELECT * FROM content_posts WHERE slug='bad'`);
    expect(p).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("publishes an image post with image_url", async () => {
    await addPost("img", 5, "post");
    await q(`UPDATE content_posts SET asset_url='https://cdn.example/x.jpg' WHERE slug='img'`);
    await runPublisher();
    expect(calls.find((c) => c.path === "1784/media")!.params).toMatchObject({ image_url: "https://cdn.example/x.jpg" });
  });
});

describe("instagram publisher, revoked token", () => {
  beforeEach(async () => {
    await resetDb();
    await setSecret("meta_access_token", "tok", "test");
    await setSecret("instagram_user_id", "1784", "test");
    setGraphFetch(async () => new Response(JSON.stringify({ error: { message: "Error validating access token", code: 190 } }), { status: 400 }));
  });
  afterAll(teardown);
  it("keeps the post queued without using up attempts", async () => {
    await addPost("tok");
    expect((await runPublisher()).failed).toEqual(["tok"]);
    expect(await one(`SELECT status, attempts FROM content_posts WHERE slug='tok'`)).toMatchObject({ status: "approved", attempts: 0 });
  });
});
