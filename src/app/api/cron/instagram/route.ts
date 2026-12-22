import { json } from "@/lib/http";
import { allow } from "@/lib/ratelimit";
import { runPublisher, checkPublishAccess } from "@/lib/meta/publisher";

// Hit hourly by .github/workflows/instagram-cron.yml. It needs no secret: it can only
// publish posts that are already approved and due, one at a time, under a lock and the
// daily cap. The request also wakes the free Render server so the worker runs.
export const dynamic = "force-dynamic";
async function run(req: Request) {
  if (!(await allow("ig-cron", 20, 3600))) return json({ error: "rate_limited" }, 429);
  try {
    const r = await runPublisher({ maxWaitMs: 150_000 });
    if (new URL(req.url).searchParams.has("check")) return json({ ...r, access: await checkPublishAccess() });
    return json(r);
  } catch (e) {
    console.error("[cron/instagram]", e);
    return json({ error: "failed", message: (e as Error).message }, 500);
  }
}
export const GET = run;
export const POST = run;
