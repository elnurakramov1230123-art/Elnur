import { hashPassword } from "../src/lib/crypto";
import { q, closeDb } from "../src/lib/db";

// Usage: npm run create-admin -- owner@example.com 'long-password'
// The owner enrols 2FA (Google Authenticator etc.) on first login.
async function main() {
  const [email, password] = process.argv.slice(2);
  if (!email || !password || password.length < 12) {
    console.error("usage: create-admin <email> <password (12+ chars)>");
    process.exit(1);
  }
  await q(`INSERT INTO admins(email, password_hash) VALUES ($1,$2) ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash`, [email.toLowerCase(), await hashPassword(password)]);
  console.log("admin ready:", email);
  await closeDb();
}
main();
