import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
process.env.DATABASE_URL ??= "postgres://nur:nur@localhost:5432/nur_test";
process.env.REDIS_URL ??= "redis://localhost:6379/1";
process.env.MASTER_KEY = crypto.randomBytes(32).toString("base64");
process.env.HARD_SPEND_CAP_USD = "100";
process.env.STORAGE_DIR = path.join(os.tmpdir(), `nur-test-${process.pid}`);
process.env.APP_URL = "https://test.local";
