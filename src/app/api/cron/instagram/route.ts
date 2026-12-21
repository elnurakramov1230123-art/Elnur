import { json } from "@/lib/http";
import { allow } from "@/lib/ratelimit";
import { runPublisher } from "@/lib/meta/publisher";

// Hit hourly by .github/workflows/instagram-cron.yml. It needs no secret: it can only
// publish posts that are already approved and due, one at a time, under a lock and the
// daily cap. The request also wakes the free Render server so the worker runs.
export const dynamic = "force-dynamic";
async function run() {
  if (!(await allow("ig-cron", 20, 3600))) return json({ error: "rate_limited" }, 429);
  try {
    return json(await runPublisher({ maxWaitMs: 150_000 }));
  } catch (e) {
    console.error("[cron/instagram]", e);
    return json({ error: "failed", message: (e as Error).message }, 500);
  }
}
export const GET = run;
export const POST = run;
