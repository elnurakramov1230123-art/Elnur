import { redis } from "./queue";

/** Fixed-window limiter. Returns true if allowed. Fails open only if Redis is down. */
export async function allow(key: string, limit: number, windowSec: number) {
  try {
    const k = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
    const n = await redis().incr(k);
    if (n === 1) await redis().expire(k, windowSec);
    return n <= limit;
  } catch {
    return true;
  }
}
