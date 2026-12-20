import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { resetDb, teardown } from "./helpers";
import { resetConfigForTests } from "../src/lib/config";

beforeAll(async () => {
  await resetDb();
});
afterAll(teardown);

describe("first owner bootstrap", () => {
  it("needs the server token, works once", async () => {
    const { bootstrapFirstAdmin } = await import("../src/lib/auth/session");
    delete process.env.ADMIN_BOOTSTRAP_TOKEN;
    resetConfigForTests();
    expect(await bootstrapFirstAdmin("", "a@b.cc", "long-password-1")).toEqual({ error: "bad_token" });
    process.env.ADMIN_BOOTSTRAP_TOKEN = "t".repeat(32);
    resetConfigForTests();
    expect(await bootstrapFirstAdmin("x".repeat(32), "a@b.cc", "long-password-1")).toEqual({ error: "bad_token" });
    expect(await bootstrapFirstAdmin("t".repeat(32), "a@b.cc", "short")).toEqual({ error: "weak" });
    expect(await bootstrapFirstAdmin("t".repeat(32), "a@b.cc", "long-password-1")).toEqual({ ok: true });
    expect(await bootstrapFirstAdmin("t".repeat(32), "c@d.ee", "long-password-2")).toEqual({ error: "already_set_up" });
    delete process.env.ADMIN_BOOTSTRAP_TOKEN;
    resetConfigForTests();
  });
});
