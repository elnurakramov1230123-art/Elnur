import { one, q, Queryable, db } from "./db";
import { audit } from "./audit";

export type SettingKey = "kill_switch" | "payme_mode" | "commercial_mode" | "autopublish_instagram";

export async function getSetting<T = unknown>(key: SettingKey, c: Queryable = db()): Promise<T> {
  const r = await one<{ value: T }>(`SELECT value FROM settings WHERE key=$1`, [key], c);
  if (!r) throw new Error(`missing setting ${key}`);
  return r.value;
}
/** Only admin routes (behind 2FA) and the kill-switch path call this. */
export async function setSetting(key: SettingKey, value: unknown, actor: string, c: Queryable = db()) {
  await q(`UPDATE settings SET value=$2, updated_by=$3, updated_at=now() WHERE key=$1`, [key, JSON.stringify(value), actor], c);
  await audit(actor, "setting.update", key, { value }, c);
}
export async function isKilled(c: Queryable = db()) {
  return (await getSetting<boolean>("kill_switch", c)) === true;
}
