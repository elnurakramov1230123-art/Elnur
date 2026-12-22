import { cookies } from "next/headers";
import { one, q } from "../db";
import { randomToken, sha256, hashPassword, verifyPassword, encrypt, decrypt } from "../crypto";
import { verifyTotp, generateSecret } from "../totp";
import { audit } from "../audit";

const CUSTOMER_COOKIE = "nb_s";
const ADMIN_COOKIE = "nb_admin";
const secure = () => process.env.NODE_ENV === "production";

// ---------- customers ----------
export async function registerCustomer(email: string, password: string, name: string, lang: string) {
  if (password.length < 8) throw new Error("password_too_short");
  const e = email.trim().toLowerCase();
  const exists = await one(`SELECT 1 FROM customers WHERE email=$1`, [e]);
  if (exists) throw new Error("email_taken");
  const r = await one<{ id: string }>(`INSERT INTO customers(email, password_hash, name, lang) VALUES ($1,$2,$3,$4) RETURNING id`, [e, await hashPassword(password), name || null, ["ru", "uz", "en"].includes(lang) ? lang : "ru"]);
  return r!.id;
}
export async function loginCustomer(email: string, password: string) {
  const c = await one<{ id: string; password_hash: string | null }>(`SELECT id, password_hash FROM customers WHERE email=$1`, [email.trim().toLowerCase()]);
  if (!c?.password_hash || !(await verifyPassword(password, c.password_hash))) return null;
  return c.id;
}
export async function startCustomerSession(customerId: string) {
  const token = randomToken();
  await q(`INSERT INTO customer_sessions(token_hash, customer_id, expires_at) VALUES ($1,$2, now() + interval '30 days')`, [sha256(token), customerId]);
  (await cookies()).set(CUSTOMER_COOKIE, token, { httpOnly: true, secure: secure(), sameSite: "lax", path: "/", maxAge: 30 * 86400 });
}
export async function currentCustomer() {
  const t = (await cookies()).get(CUSTOMER_COOKIE)?.value;
  if (!t) return null;
  return one<{ id: string; email: string; name: string | null; lang: string }>(
    `SELECT c.id, c.email, c.name, c.lang FROM customer_sessions s JOIN customers c ON c.id=s.customer_id WHERE s.token_hash=$1 AND s.expires_at > now()`,
    [sha256(t)],
  );
}
export async function logoutCustomer() {
  const jar = await cookies();
  const t = jar.get(CUSTOMER_COOKIE)?.value;
  if (t) await q(`DELETE FROM customer_sessions WHERE token_hash=$1`, [sha256(t)]);
  jar.delete(CUSTOMER_COOKIE);
}

// ---------- admins (password + mandatory TOTP) ----------
export async function adminPasswordLogin(email: string, password: string) {
  const a = await one<{ id: string; password_hash: string; totp_enabled: boolean }>(`SELECT id, password_hash, totp_enabled FROM admins WHERE email=$1`, [email.trim().toLowerCase()]);
  if (!a || !(await verifyPassword(password, a.password_hash))) {
    await audit("anonymous", "admin.login_failed", email.slice(0, 100));
    return null;
  }
  const token = randomToken();
  await q(`INSERT INTO admin_sessions(token_hash, admin_id, mfa_passed, expires_at) VALUES ($1,$2,false, now() + interval '15 minutes')`, [sha256(token), a.id]);
  (await cookies()).set(ADMIN_COOKIE, token, { httpOnly: true, secure: secure(), sameSite: "strict", path: "/", maxAge: 12 * 3600 });
  return { totpEnabled: a.totp_enabled };
}

type AdminSession = { admin_id: string; email: string; mfa_passed: boolean; totp_enabled: boolean; totp_secret_enc: string | null; last_totp_step: string; token_hash: string };
async function adminSession(): Promise<AdminSession | null> {
  const t = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!t) return null;
  return one<AdminSession>(
    `SELECT s.admin_id, s.mfa_passed, s.token_hash, a.email, a.totp_enabled, a.totp_secret_enc, a.last_totp_step
     FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=$1 AND s.expires_at > now()`,
    [sha256(t)],
  );
}

/** First login: generate a TOTP secret to enrol (shown once as QR/otpauth URL). */
export async function beginTotpEnrolment() {
  const s = await adminSession();
  if (!s || s.totp_enabled) return null;
  const secret = generateSecret();
  await q(`UPDATE admins SET totp_secret_enc=$2 WHERE id=$1`, [s.admin_id, encrypt(secret, `totp:${s.admin_id}`)]);
  return { secret, email: s.email };
}

export async function verifyAdminTotp(code: string) {
  const s = await adminSession();
  if (!s?.totp_secret_enc) return false;
  const secret = decrypt(s.totp_secret_enc, `totp:${s.admin_id}`).toString();
  const step = verifyTotp(secret, code.trim(), Number(s.last_totp_step));
  if (step === null) {
    await audit(`admin:${s.email}`, "admin.totp_failed", null);
    return false;
  }
  await q(`UPDATE admins SET last_totp_step=$2, totp_enabled=true WHERE id=$1`, [s.admin_id, step]);
  await q(`UPDATE admin_sessions SET mfa_passed=true, expires_at=now() + interval '12 hours' WHERE token_hash=$1`, [s.token_hash]);
  await audit(`admin:${s.email}`, "admin.login", null);
  return true;
}

/** Use in every admin page/route. Returns the actor string or null. */
export async function requireAdmin(): Promise<string | null> {
  const s = await adminSession();
  return s?.mfa_passed ? `admin:${s.email}` : null;
}
export async function adminPending() {
  const s = await adminSession();
  return s ? { mfaPassed: s.mfa_passed, totpEnabled: s.totp_enabled, email: s.email } : null;
}
export async function logoutAdmin() {
  const jar = await cookies();
  const t = jar.get(ADMIN_COOKIE)?.value;
  if (t) await q(`DELETE FROM admin_sessions WHERE token_hash=$1`, [sha256(t)]);
  jar.delete(ADMIN_COOKIE);
}

/** First owner account on a fresh server, unlocked by ADMIN_BOOTSTRAP_TOKEN
 *  (visible only to whoever controls the server's environment). Works once:
 *  as soon as any admin exists it is refused. 2FA is enrolled at first login. */
export async function bootstrapFirstAdmin(token: string, email: string, password: string) {
  const { config } = await import("../config");
  const { safeEqual, hashPassword } = await import("../crypto");
  const expected = config().ADMIN_BOOTSTRAP_TOKEN;
  if (!expected || expected.length < 16 || !safeEqual(token, expected)) return { error: "bad_token" as const };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 12) return { error: "weak" as const };
  const { tx } = await import("../db");
  return tx(async (c) => {
    await c.query("LOCK TABLE admins IN EXCLUSIVE MODE");
    const n = await c.query("SELECT 1 FROM admins LIMIT 1");
    if (n.rowCount) return { error: "already_set_up" as const };
    await c.query(`INSERT INTO admins(email, password_hash) VALUES ($1,$2)`, [email.toLowerCase(), await hashPassword(password)]);
    const { audit } = await import("../audit");
    await audit(`admin:${email.toLowerCase()}`, "admin.bootstrap", null, {}, c);
    return { ok: true as const };
  });
}
export async function hasAnyAdmin() {
  const r = await one(`SELECT 1 FROM admins LIMIT 1`);
  return !!r;
}

// ---------- password recovery via the owner's Telegram ----------
// The link is sent only to telegram_owner_chat_id (checked by the bot). It is
// single-use, lives 15 minutes, and changes only the password: 2FA stays on.
export async function issueAdminResetLinks() {
  const admins = await q<{ id: string; email: string }>(`SELECT id, email FROM admins ORDER BY created_at`);
  await q(`DELETE FROM admin_reset_tokens WHERE expires_at < now() OR used_at IS NOT NULL`);
  const out: { email: string; token: string }[] = [];
  for (const a of admins) {
    const token = randomToken();
    await q(`INSERT INTO admin_reset_tokens(token_hash, admin_id, expires_at) VALUES ($1,$2, now() + interval '15 minutes')`, [sha256(token), a.id]);
    out.push({ email: a.email, token });
  }
  await audit("owner:telegram", "admin.reset_link_issued", null, { count: out.length });
  return out;
}

export async function resetAdminPassword(token: string, password: string) {
  if (password.length < 12) return { error: "weak" as const };
  const { tx } = await import("../db");
  return tx(async (c) => {
    const r = await c.query<{ admin_id: string; email: string }>(
      `UPDATE admin_reset_tokens t SET used_at=now() FROM admins a
       WHERE t.token_hash=$1 AND t.used_at IS NULL AND t.expires_at > now() AND a.id=t.admin_id
       RETURNING t.admin_id, a.email`, [sha256(token)]);
    const row = r.rows[0];
    if (!row) return { error: "bad_token" as const };
    await c.query(`UPDATE admins SET password_hash=$2 WHERE id=$1`, [row.admin_id, await hashPassword(password)]);
    await c.query(`DELETE FROM admin_sessions WHERE admin_id=$1`, [row.admin_id]);
    await audit(`admin:${row.email}`, "admin.password_reset", null, {}, c);
    return { ok: true as const, email: row.email };
  });
}
