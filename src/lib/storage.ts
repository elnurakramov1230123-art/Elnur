import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config";
import { encryptBuffer, decryptBuffer, sha256, randomToken } from "./crypto";
import { q, one } from "./db";
import { audit } from "./audit";

// Photos are encrypted at rest with per-file AAD bound to the order id, and
// stored under one directory per order, so a key for one order's file can
// never decrypt another's. STORAGE_DIR can point to a volume in an
// Uzbekistan data centre if local data-residency rules require it.

export const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

function sniffMime(buf: Buffer): string | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

function fullPath(key: string) {
  const root = path.resolve(config().STORAGE_DIR);
  const p = path.resolve(root, key);
  if (!p.startsWith(root + path.sep)) throw new Error("bad storage key");
  return p;
}

export async function saveOrderFile(orderId: string, role: "source" | "result" | "receipt", data: Buffer, styleCode: string | null = null) {
  if (data.length === 0 || data.length > MAX_UPLOAD_BYTES) throw new UploadError("size");
  const mime = sniffMime(data);
  if (!mime || !ALLOWED_MIME.has(mime)) throw new UploadError("type");
  const key = `orders/${orderId}/${role}/${randomToken(12)}.bin`;
  const p = fullPath(key);
  await fs.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
  await fs.writeFile(p, encryptBuffer(data, `file:${orderId}:${key}`), { mode: 0o600 });
  const row = await one<{ id: string }>(
    `INSERT INTO order_files(order_id, role, storage_key, mime, bytes, sha256, style_code) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [orderId, role, key, mime, data.length, sha256(data), styleCode],
  );
  return { id: row!.id, key, mime };
}

export async function readOrderFile(orderId: string, fileId: string): Promise<{ data: Buffer; mime: string } | null> {
  const f = await one<{ storage_key: string; mime: string }>(
    `SELECT storage_key, mime FROM order_files WHERE id=$1 AND order_id=$2 AND deleted_at IS NULL`,
    [fileId, orderId],
  );
  if (!f) return null;
  const blob = await fs.readFile(fullPath(f.storage_key));
  return { data: decryptBuffer(blob, `file:${orderId}:${f.storage_key}`), mime: f.mime };
}

async function shred(key: string) {
  const p = fullPath(key);
  try {
    const st = await fs.stat(p);
    // Overwrite before unlink; ciphertext is useless without MASTER_KEY anyway.
    await fs.writeFile(p, Buffer.alloc(st.size));
    await fs.unlink(p);
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
}

/** "all" means the customer's photos (source + result); payment receipts are only
 *  removed explicitly or by retention, because the owner may need them for disputes. */
export async function deleteOrderFiles(orderId: string, role: "source" | "result" | "receipt" | "all", actor: string) {
  const rows = await q<{ id: string; storage_key: string }>(
    `SELECT id, storage_key FROM order_files WHERE order_id=$1 AND deleted_at IS NULL AND (($2='all' AND role<>'receipt') OR role=$2)`,
    [orderId, role],
  );
  for (const r of rows) {
    await shred(r.storage_key);
    await q(`UPDATE order_files SET deleted_at=now() WHERE id=$1`, [r.id]);
  }
  if (role === "source" || role === "all") await q(`UPDATE orders SET sources_purged_at=now() WHERE id=$1`, [orderId]);
  await audit(actor, "files.delete", orderId, { role, count: rows.length });
  return rows.length;
}

/** Retention policy: sources after SOURCE_RETENTION_HOURS once the order is finished
 *  (or abandoned), results after RESULT_RETENTION_DAYS from delivery. */
export async function purgeExpired() {
  const { SOURCE_RETENTION_HOURS: h, RESULT_RETENTION_DAYS: d } = config();
  const src = await q<{ id: string }>(
    `SELECT id FROM orders WHERE sources_purged_at IS NULL AND (
        (status IN ('delivered','cancelled','refunded') AND updated_at < now() - make_interval(hours => $1::int))
     OR (status IN ('draft','awaiting_payment') AND created_at < now() - make_interval(hours => $1::int)))`,
    [h],
  );
  for (const o of src) await deleteOrderFiles(o.id, "source", "system:retention");
  const res = await q<{ id: string }>(
    `SELECT DISTINCT o.id FROM orders o JOIN order_files f ON f.order_id=o.id AND f.role='result' AND f.deleted_at IS NULL
     WHERE o.delivered_at < now() - make_interval(days => $1::int)`,
    [d],
  );
  for (const o of res) await deleteOrderFiles(o.id, "result", "system:retention");
  // Payment receipts are kept as long as results (for disputes), then shredded.
  const rc = await q<{ id: string }>(
    `SELECT DISTINCT o.id FROM orders o JOIN order_files f ON f.order_id=o.id AND f.role='receipt' AND f.deleted_at IS NULL
     WHERE COALESCE(o.delivered_at, CASE WHEN o.status IN ('cancelled','refunded') THEN o.updated_at END) < now() - make_interval(days => $1::int)`,
    [d],
  );
  for (const o of rc) await deleteOrderFiles(o.id, "receipt", "system:retention");
  return { sources: src.length, results: res.length, receipts: rc.length };
}

export class UploadError extends Error {
  constructor(public reason: "size" | "type" | "count" | "state") {
    super(`upload rejected: ${reason}`);
  }
}

export async function deleteOneFile(orderId: string, fileId: string, actor: string) {
  const f = await one<{ storage_key: string }>(`SELECT storage_key FROM order_files WHERE id=$1 AND order_id=$2 AND deleted_at IS NULL`, [fileId, orderId]);
  if (!f) return;
  await shred(f.storage_key);
  await q(`UPDATE order_files SET deleted_at=now() WHERE id=$1`, [fileId]);
  await audit(actor, "file.delete", orderId, { fileId });
}
