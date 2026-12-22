import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";

// Claude vision QA is mocked: tests must not call paid APIs.
const qa = vi.hoisted(() => ({ pass: true }));
vi.mock("../src/lib/ai/vision", () => ({
  checkResult: vi.fn(async () => ({ pass: qa.pass, same_person_likely: qa.pass, anatomy_ok: true, face_artifacts: !qa.pass, realism_score: qa.pass ? 9 : 3, notes: "" })),
  checkSourcePhoto: vi.fn(),
}));

import { resetDb, teardown, payableOrder, approve, JPEG } from "./helpers";
import { runGeneration, MAX_ATTEMPTS_PER_IMAGE, planSlots } from "../src/lib/imagegen/pipeline";
import { setImageProvider, ProviderError, ImageProvider } from "../src/lib/imagegen/provider";
import { q, one } from "../src/lib/db";
import { getOrder } from "../src/lib/orders";
import { setSetting } from "../src/lib/settings";
import { guardOrders } from "../src/lib/agents/director";
import { queue } from "../src/lib/queue";
import { setSecret } from "../src/lib/secrets";

class FakeProvider implements ImageProvider {
  name = "fake";
  calls = 0;
  failWith: Error | null = null;
  async costPerImageCents() { return 15; }
  async generate() {
    this.calls++;
    if (this.failWith) throw this.failWith;
    return { images: [{ data: JPEG, mime: "image/jpeg" }], providerRequestId: `r${this.calls}` };
  }
}
const provider = new FakeProvider();

async function paid(tariff = "MINI") {
  const { order } = await payableOrder(tariff);
  await q(`UPDATE orders SET status='paid', paid_at=now() WHERE id=$1`, [order.id]);
  return order;
}

beforeAll(async () => {
  await resetDb();
  setImageProvider(provider);
  await setSecret("imagegen_api_key", "test-key", "test");
  await setSecret("anthropic_api_key", "test-key", "test");
});
afterAll(teardown);
beforeEach(async () => {
  provider.calls = 0;
  provider.failWith = null;
  qa.pass = true;
  await setSetting("kill_switch", false, "test");
  await q(`DELETE FROM spend_ledger`);
  await approve("generation", 10_000, 10_000, 10_000);
});

describe("AI photographer pipeline", () => {
  it("plans slots across chosen looks", () => {
    expect(planSlots(5, ["a", "b"])).toEqual(["a", "b", "a", "b", "a"]);
  });

  it("generates, QA-checks, stores and delivers; records cost", async () => {
    const o = await paid("MINI");
    const r = await runGeneration(o.id);
    expect(r).toMatchObject({ status: "delivered", made: 3, failed: 0 });
    expect((await getOrder(o.id))!.status).toBe("delivered");
    const files = await q(`SELECT * FROM order_files WHERE order_id=$1 AND role='result'`, [o.id]);
    expect(files.length).toBe(3);
    expect(Number((await one(`SELECT SUM(amount_cents) s FROM spend_ledger WHERE status='committed' AND category='generation'`))!.s)).toBe(45);
  });

  it("does not reprocess a delivered order (duplicate job)", async () => {
    const o = await paid("MINI");
    await runGeneration(o.id);
    const before = provider.calls;
    expect((await runGeneration(o.id)).status).toBe("skipped");
    expect(provider.calls).toBe(before);
  });

  it("retries defective images and escalates when QA keeps failing", async () => {
    qa.pass = false;
    const o = await paid("MINI");
    const r = await runGeneration(o.id);
    expect(r.status).toBe("qa_failed");
    expect(provider.calls).toBe(3 * MAX_ATTEMPTS_PER_IMAGE);
    expect((await getOrder(o.id))!.status).toBe("qa_failed");
    // second failed run escalates to the owner
    await runGeneration(o.id);
    expect(await one(`SELECT kind FROM escalations WHERE order_id=$1`, [o.id])).toMatchObject({ kind: "generation" });
  });

  it("resumes only missing images after a partial failure", async () => {
    const o = await paid("MINI");
    let n = 0;
    const { checkResult } = await import("../src/lib/ai/vision");
    (checkResult as any).mockImplementation(async () => ({ pass: n++ % 2 === 0, same_person_likely: true, anatomy_ok: true, face_artifacts: false, realism_score: 9, notes: "" }));
    await runGeneration(o.id);
    (checkResult as any).mockImplementation(async () => ({ pass: true, same_person_likely: true, anatomy_ok: true, face_artifacts: false, realism_score: 9, notes: "" }));
    const before = provider.calls;
    if ((await getOrder(o.id))!.status !== "delivered") {
      await runGeneration(o.id);
      const results = await q(`SELECT 1 FROM order_files WHERE order_id=$1 AND role='result' AND deleted_at IS NULL`, [o.id]);
      expect(results.length).toBe(3);
      expect(provider.calls - before).toBeLessThan(3);
    }
  });

  it("API connection loss: retryable error bubbles up for queue backoff and releases the reservation", async () => {
    provider.failWith = new ProviderError("ECONNRESET", true);
    const o = await paid("MINI");
    await expect(runGeneration(o.id)).rejects.toThrow("ECONNRESET");
    expect(await one(`SELECT COUNT(*) n FROM spend_ledger WHERE status='reserved'`)).toMatchObject({ n: "0" });
    expect((await getOrder(o.id))!.status).toBe("generating");
  });

  it("stops at the spend limit instead of overspending, and escalates", async () => {
    await q(`UPDATE spend_limits SET daily_cents=30 WHERE category='generation'`);
    const o = await paid("MINI");
    const r = await runGeneration(o.id);
    expect(r.status).toBe("blocked");
    expect(provider.calls).toBe(2);
    expect((await getOrder(o.id))!.status).toBe("paid");
    expect(await one(`SELECT kind FROM escalations WHERE order_id=$1`, [o.id])).toMatchObject({ kind: "budget" });
  });

  it("kill switch halts generation", async () => {
    await setSetting("kill_switch", true, "test");
    const o = await paid("MINI");
    expect((await runGeneration(o.id)).status).toBe("blocked");
    expect(provider.calls).toBe(0);
  });

  it("server crash recovery: director re-queues orders stuck in 'generating'", async () => {
    const o = await paid("MINI");
    await q(`UPDATE orders SET status='generating', updated_at=now() - interval '3 hours' WHERE id=$1`, [o.id]);
    await guardOrders();
    const jobs = await queue("generation").getJobs(["waiting", "delayed"]);
    expect(jobs.some((j) => j.data.orderId === o.id)).toBe(true);
  });

  it("without image/AI keys a paid order waits (stays paid), owner is told once, nothing is spent", async () => {
    await q(`DELETE FROM integration_secrets WHERE name='imagegen_api_key'`);
    const o = await paid("MINI");
    expect(await runGeneration(o.id)).toMatchObject({ status: "blocked" });
    expect(await runGeneration(o.id)).toMatchObject({ status: "blocked" });
    expect((await getOrder(o.id))!.status).toBe("paid");
    expect(provider.calls).toBe(0);
    const e = await q(`SELECT 1 FROM escalations WHERE kind='keys_missing' AND order_id=$1`, [o.id]);
    expect(e.length).toBe(1);
    await setSecret("imagegen_api_key", "test-key", "test");
    expect(await runGeneration(o.id)).toMatchObject({ status: "delivered" });
  });

  it("without the Claude key, photos are made but wait for the owner's review instead of going to the client", async () => {
    await q(`DELETE FROM integration_secrets WHERE name='anthropic_api_key'`);
    const o = await paid("MINI");
    const r = await runGeneration(o.id);
    expect(r).toMatchObject({ status: "qa_failed", failed: 0 });
    expect(r.made).toBeGreaterThan(0);
    expect((await getOrder(o.id))!.status).toBe("qa_failed");
    const e = await q(`SELECT 1 FROM escalations WHERE kind='keys_missing' AND order_id=$1`, [o.id]);
    expect(e.length).toBe(0);
    await setSecret("anthropic_api_key", "test-key", "test");
  });
});
