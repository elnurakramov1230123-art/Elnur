import { encrypt, decrypt } from "./crypto";
import { one, q } from "./db";
import { audit } from "./audit";

// Everything the setup wizard collects. Values never leave the server
// unencrypted except to call the provider they belong to.
export const SECRET_FIELDS = {
  anthropic_api_key: { label: "Claude API key", group: "claude" },
  imagegen_api_key: { label: "Image generation API key (fal.ai)", group: "imagegen" },
  imagegen_model: { label: "Image model id (e.g. fal-ai/flux-pro/kontext)", group: "imagegen", plain: true },
  imagegen_cost_cents: { label: "Cost per generated image, US cents", group: "imagegen", plain: true },
  telegram_bot_token: { label: "Telegram bot token (from @BotFather)", group: "telegram" },
  telegram_webhook_secret: { label: "Telegram webhook secret (auto-generated)", group: "telegram" },
  telegram_owner_chat_id: { label: "Owner Telegram chat id (for reports)", group: "telegram", plain: true },
  payme_merchant_id: { label: "Payme merchant id", group: "payme", plain: true },
  payme_test_key: { label: "Payme TEST key (sandbox)", group: "payme" },
  payme_live_key: { label: "Payme LIVE key", group: "payme" },
  card_number: { label: "Номер карты для переводов (Uzcard/Humo)", group: "card" },
  card_holder: { label: "Имя получателя, как в банке", group: "card", plain: true },
  meta_access_token: { label: "Meta system user access token", group: "meta" },
  meta_ad_account_id: { label: "Meta ad account id (act_...)", group: "meta", plain: true },
  meta_page_id: { label: "Facebook page id", group: "meta", plain: true },
  instagram_user_id: { label: "Instagram business account id", group: "meta", plain: true },
  meta_app_secret: { label: "Meta app secret (webhook signature)", group: "meta" },
  meta_verify_token: { label: "Meta webhook verify token", group: "meta" },
} as const;
export type SecretName = keyof typeof SECRET_FIELDS;

export async function setSecret(name: SecretName, value: string, actor: string) {
  const v = value.trim();
  await q(
    `INSERT INTO integration_secrets(name, ciphertext, last4, updated_at, verified_at, verify_error)
     VALUES ($1,$2,$3,now(),NULL,NULL)
     ON CONFLICT (name) DO UPDATE SET ciphertext=EXCLUDED.ciphertext, last4=EXCLUDED.last4, updated_at=now(), verified_at=NULL, verify_error=NULL`,
    [name, encrypt(v, `secret:${name}`), v.slice(-4)],
  );
  await audit(actor, "secret.set", name, { last4: (SECRET_FIELDS[name] as any).plain ? v : "…" + v.slice(-4) });
}
export async function getSecret(name: SecretName): Promise<string | null> {
  const r = await one<{ ciphertext: string }>(`SELECT ciphertext FROM integration_secrets WHERE name=$1`, [name]);
  return r ? decrypt(r.ciphertext, `secret:${name}`).toString() : null;
}
export async function requireSecret(name: SecretName): Promise<string> {
  const v = await getSecret(name);
  if (!v) throw new IntegrationNotConfigured(name);
  return v;
}
export async function markVerified(name: SecretName, error: string | null) {
  await q(`UPDATE integration_secrets SET verified_at = CASE WHEN $2::text IS NULL THEN now() ELSE NULL END, verify_error=$2 WHERE name=$1`, [name, error]);
}
export async function secretStatus() {
  return q<{ name: string; last4: string; verified_at: Date | null; verify_error: string | null; updated_at: Date }>(
    `SELECT name, last4, verified_at, verify_error, updated_at FROM integration_secrets`,
  );
}
export class IntegrationNotConfigured extends Error {
  constructor(public secret: string) {
    super(`Integration not configured: ${secret}`);
  }
}
