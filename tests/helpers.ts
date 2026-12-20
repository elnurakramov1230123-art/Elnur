import { db, q, closeDb } from "../src/lib/db";
import { migrate } from "../scripts/migrate";
import { redis, closeQueues } from "../src/lib/queue";
import { setSecret } from "../src/lib/secrets";
import { registerCustomer } from "../src/lib/auth/session";
import { createOrder, recordConsent, markReadyForPayment } from "../src/lib/orders";
import { saveOrderFile } from "../src/lib/storage";

export async function resetDb() {
  await db().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate();
  await redis().flushdb();
}
export async function teardown() {
  await closeQueues();
  await closeDb();
}

// Minimal valid JPEG header + filler (enough for MIME sniffing).
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);

export async function customer(email = `c${Math.random().toString(36).slice(2)}@test.uz`) {
  return registerCustomer(email, "password123", "Test", "ru");
}

/** A web order with one photo and consent, ready for Payme. */
export async function payableOrder(tariff = "MINI") {
  const cid = await customer();
  const o = await createOrder({ customerId: cid, tariffCode: tariff, styleCodes: ["studio_portrait", "business"], channel: "web" });
  await saveOrderFile(o.id, "source", JPEG);
  await recordConsent(o.id, cid, false);
  const ready = await markReadyForPayment(o.id, cid);
  return { cid, order: ready };
}

export const PAYME_KEY = "test-key-123";
export const auth = (key = PAYME_KEY) => "Basic " + Buffer.from(`Paycom:${key}`).toString("base64");
export async function configurePayme() {
  await setSecret("payme_merchant_id", "65f0000000000000000000aa", "test");
  await setSecret("payme_test_key", PAYME_KEY, "test");
}
export async function approve(category: "ads" | "generation" | "llm", d = 1000, m = 5000, t = 5000) {
  await q(`UPDATE spend_limits SET daily_cents=$2, monthly_cents=$3, total_cents=$4, approved_at=now(), approved_by='test' WHERE category=$1`, [category, d, m, t]);
}
