import { Queue } from "bullmq";
import IORedis from "ioredis";
import { config } from "./config";

let conn: IORedis | null = null;
export function redis() {
  if (!conn) conn = new IORedis(config().REDIS_URL, { maxRetriesPerRequest: null });
  return conn;
}
const queues = new Map<string, Queue>();
export function queue(name: "generation" | "notify" | "director" | "publisher") {
  if (!queues.has(name)) queues.set(name, new Queue(name, { connection: redis() }));
  return queues.get(name)!;
}

/** jobId = order id, so a duplicate Payme callback can never start a second generation. */
export async function enqueueGeneration(orderId: string, reason = "paid") {
  await queue("generation").add(
    "generate",
    { orderId, reason },
    { jobId: `gen-${orderId}-${reason}`, attempts: 3, backoff: { type: "exponential", delay: 60_000 }, removeOnComplete: 1000, removeOnFail: 1000 },
  );
}
export async function enqueueNotify(kind: string, payload: Record<string, unknown>, jobId?: string) {
  await queue("notify").add(kind, payload, { jobId, attempts: 5, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: 1000 });
}
export async function closeQueues() {
  for (const q of queues.values()) await q.close();
  queues.clear();
  if (conn) await conn.quit();
  conn = null;
}
