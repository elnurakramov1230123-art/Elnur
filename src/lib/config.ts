import { z } from "zod";

// Only infrastructure settings live in the environment. Integration keys
// (Claude, image API, Telegram, Meta, Payme) are entered once in the admin
// setup wizard and stored encrypted in the database.
const schema = z.object({
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z.string().default("postgres://nur:nur@localhost:5432/nur"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  APP_URL: z.string().default("http://localhost:3000"),
  // 32 bytes, base64. Encrypts secrets and stored photos. Never commit it.
  MASTER_KEY: z.string().optional(),
  STORAGE_DIR: z.string().default("./data/storage"),
  // Absolute ceiling (USD) for any spend category, set by whoever deploys the
  // server. The admin UI cannot set limits above it; the AI cannot touch it.
  HARD_SPEND_CAP_USD: z.coerce.number().nonnegative().default(0),
  SOURCE_RETENTION_HOURS: z.coerce.number().positive().default(72),
  RESULT_RETENTION_DAYS: z.coerce.number().positive().default(30),
  META_GRAPH_VERSION: z.string().default("v24.0"),
  ADMIN_BOOTSTRAP_TOKEN: z.string().optional(),
  // For reporting only (USD costs vs UZS revenue). Update to the current CBU rate.
  USD_UZS_RATE: z.coerce.number().positive().default(12600),
  PAYME_FEE_PERCENT: z.coerce.number().nonnegative().default(2),
});

export type Config = z.infer<typeof schema>;
let cached: Config | null = null;
export function config(): Config {
  // On Render the public URL is provided as RENDER_EXTERNAL_URL.
  if (!cached) cached = schema.parse({ ...process.env, APP_URL: process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || undefined });
  return cached;
}
export function resetConfigForTests() {
  cached = null;
}
