import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { resetDb, teardown, approve } from "./helpers";
import { reserve, commit, release, remaining, setLimits, SpendBlocked } from "../src/lib/spend";
import { setSetting } from "../src/lib/settings";
import { q } from "../src/lib/db";

beforeAll(resetDb);
afterAll(teardown);
beforeEach(async () => {
  await q(`DELETE FROM spend_ledger`);
  await setSetting("kill_switch", false, "test");
});

describe("server-side spend limits", () => {
  it("blocks everything by default (zero, unapproved)", async () => {
    for (const c of ["ads", "generation", "llm"] as const) await expect(reserve(c, 1, "x")).rejects.toBeInstanceOf(SpendBlocked);
    expect((await remaining("ads")).approved).toBe(false);
  });

  it("enforces daily, monthly and total limits atomically", async () => {
    await approve("generation", 100, 150, 200);
    const a = await reserve("generation", 60, "o1");
    await expect(reserve("generation", 50, "o2")).rejects.toThrow(/daily/);
    await commit(a, 40); // actual lower than reserved frees headroom
    await reserve("generation", 60, "o3");
    await expect(reserve("generation", 1, "o4")).rejects.toThrow(/daily/);
    await q(`UPDATE spend_ledger SET created_at = now() - interval '2 days'`); // yesterday's spend: day resets
    await reserve("generation", 50, "o5");
    await expect(reserve("generation", 10, "o6")).rejects.toThrow(/monthly|total/);
  });

  it("concurrent reservations never exceed the limit", async () => {
    await approve("llm", 100, 100, 100);
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => reserve("llm", 10, `c${i}`)));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(10);
  });

  it("is idempotent per key and releases cleanly", async () => {
    await approve("llm", 100, 100, 100);
    const a = await reserve("llm", 50, "x", "same-key");
    const b = await reserve("llm", 50, "x", "same-key");
    expect(a).toBe(b);
    await release(a);
    expect((await remaining("llm")).day).toBe(100);
  });

  it("kill switch blocks all spend", async () => {
    await approve("ads", 1000, 1000, 1000);
    await setSetting("kill_switch", true, "test");
    await expect(reserve("ads", 1, "x")).rejects.toThrow(/kill switch/);
  });

  it("owner limits cannot exceed the server hard cap", async () => {
    await expect(setLimits("ads", { daily: 100, monthly: 1000, total: 100_01 }, "admin:test")).rejects.toThrow(/hard cap/);
    await expect(setLimits("ads", { daily: 500, monthly: 100, total: 1000 }, "admin:test")).rejects.toThrow();
    await setLimits("ads", { daily: 100, monthly: 1000, total: 10_000 }, "admin:test");
  });

  it("audit log is append-only", async () => {
    await q(`INSERT INTO audit_log(actor, action) VALUES ('t','t')`);
    await expect(q(`UPDATE audit_log SET action='x'`)).rejects.toThrow(/append-only/);
    await expect(q(`DELETE FROM audit_log`)).rejects.toThrow(/append-only/);
  });
});
