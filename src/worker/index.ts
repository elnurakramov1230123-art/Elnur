import { Worker } from "bullmq";
import { redis, queue, closeQueues } from "../lib/queue";
import { runGeneration } from "../lib/imagegen/pipeline";
import { notify } from "../lib/agents/notifier";
import { directorTick, dailyReport } from "../lib/agents/director";
import { closeDb } from "../lib/db";
import { audit } from "../lib/audit";
import { runPublisher } from "../lib/meta/publisher";

// Background process: generation, notifications, and the scheduled director.
// Runs 24/7 in its own container; restarts resume from Redis + Postgres state.

const connection = redis();

const gen = new Worker(
  "generation",
  async (job) => {
    const r = await runGeneration(job.data.orderId);
    await audit("agent:photographer", "job.done", job.data.orderId, { ...r, reason: job.data.reason });
    return r;
  },
  { connection, concurrency: 2 },
);

const notifier = new Worker("notify", async (job) => notify(job.name, job.data), { connection, concurrency: 4 });

const director = new Worker(
  "director",
  async (job) => {
    if (job.name === "tick") return directorTick();
    if (job.name === "daily_report") return notify("owner_report", { text: await dailyReport() });
  },
  { connection, concurrency: 1 },
);

const publisher = new Worker(
  "publisher",
  async () => {
    const r = await runPublisher();
    if (r.published.length || r.failed.length) console.log("[publisher]", JSON.stringify(r));
    return r;
  },
  { connection, concurrency: 1, lockDuration: 5 * 60_000 },
);

for (const w of [gen, notifier, director, publisher]) w.on("failed", (job, err) => console.error(`[${w.name}] job ${job?.id} failed:`, err.message));

async function schedule() {
  const d = queue("director");
  await d.upsertJobScheduler("director-tick", { every: 15 * 60_000 }, { name: "tick" });
  await queue("publisher").upsertJobScheduler("instagram-publish", { every: 10 * 60_000 }, { name: "run", opts: { removeOnComplete: 100, removeOnFail: 100 } });
  await d.upsertJobScheduler("daily-report", { pattern: "0 21 * * *", tz: "Asia/Tashkent" }, { name: "daily_report" });
}
schedule().then(() => console.log("worker started"));

async function shutdown() {
  await Promise.all([gen.close(), notifier.close(), director.close(), publisher.close()]);
  await closeQueues();
  await closeDb();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
