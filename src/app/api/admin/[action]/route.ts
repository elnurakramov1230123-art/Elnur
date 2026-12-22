import { json, sameOrigin, clientIp, errorResponse } from "@/lib/http";
import { adminPasswordLogin, verifyAdminTotp, beginTotpEnrolment, requireAdmin, logoutAdmin, adminPending } from "@/lib/auth/session";
import { allow } from "@/lib/ratelimit";
import { setSecret, SECRET_FIELDS, SecretName, markVerified, getSecret } from "@/lib/secrets";
import { setLimits, SpendCategory } from "@/lib/spend";
import { setSetting } from "@/lib/settings";
import { otpauthUrl } from "@/lib/totp";
import { randomToken } from "@/lib/crypto";
import { config } from "@/lib/config";
import { q, one } from "@/lib/db";
import { audit } from "@/lib/audit";
import { setPrice } from "@/lib/catalog";
import { queue, enqueueGeneration } from "@/lib/queue";
import { pauseAll, activate, pause, createPausedCampaign, verifyAccount } from "@/lib/meta/ads";
import { draftAdCopy } from "@/lib/ai/copywriter";

export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  if (!sameOrigin(req)) return json({ error: "forbidden" }, 403);
  const { action } = await params;
  const ip = clientIp(req);
  try {
    // ---- pre-auth ----
    if (action === "login") {
      if (!(await allow(`admin-login:${ip}`, 10, 900))) return json({ error: "rate_limited" }, 429);
      const b = await req.json();
      const r = await adminPasswordLogin(String(b.email ?? ""), String(b.password ?? ""));
      return r ? json(r) : json({ error: "invalid" }, 401);
    }
    if (action === "bootstrap") {
      if (!(await allow(`admin-bootstrap:${ip}`, 5, 3600))) return json({ error: "rate_limited" }, 429);
      const b = await req.json();
      const { bootstrapFirstAdmin } = await import("@/lib/auth/session");
      const r = await bootstrapFirstAdmin(String(b.token ?? ""), String(b.email ?? ""), String(b.password ?? ""));
      return "ok" in r ? json(r) : json(r, r.error === "already_set_up" ? 409 : 400);
    }
    if (action === "reset-password") {
      if (!(await allow(`admin-reset:${ip}`, 10, 3600))) return json({ error: "rate_limited" }, 429);
      const b = await req.json();
      const { resetAdminPassword } = await import("@/lib/auth/session");
      const r = await resetAdminPassword(String(b.token ?? ""), String(b.password ?? ""));
      return "ok" in r ? json(r) : json(r, 400);
    }
    if (action === "totp-enroll") {
      const r = await beginTotpEnrolment();
      if (!r) return json({ error: "forbidden" }, 403);
      const url = otpauthUrl(r.secret, r.email);
      // QR rendered on the server as an SVG string: the secret never goes to a third-party QR service.
      const QR = await import("qrcode");
      const qr = await QR.toString(url, { type: "svg", margin: 1, width: 220 });
      return json({ secret: r.secret, url, qr });
    }
    if (action === "totp") {
      if (!(await allow(`admin-totp:${ip}`, 10, 900))) return json({ error: "rate_limited" }, 429);
      const b = await req.json();
      return (await verifyAdminTotp(String(b.code ?? ""))) ? json({ ok: true }) : json({ error: "invalid" }, 401);
    }
    if (action === "logout") {
      await logoutAdmin();
      return json({ ok: true });
    }

    // ---- everything below requires password + 2FA ----
    const actor = await requireAdmin();
    if (!actor) return json({ error: "unauthorized", pending: await adminPending() }, 401);
    const isForm = (req.headers.get("content-type") ?? "").includes("multipart/form-data");
    const b: any = isForm ? Object.fromEntries((await req.formData()).entries()) : await req.json().catch(() => ({}));

    switch (action) {
      case "secret": {
        if (!(b.name in SECRET_FIELDS) || typeof b.value !== "string" || !b.value.trim()) return json({ error: "bad" }, 400);
        await setSecret(b.name as SecretName, b.value, actor);
        return json({ ok: true });
      }
      case "verify":
        return json(await verifyIntegration(String(b.integration)));
      case "telegram-webhook": {
        const { setWebhook } = await import("@/lib/telegram/api");
        let s = await getSecret("telegram_webhook_secret");
        if (!s) {
          s = randomToken(24);
          await setSecret("telegram_webhook_secret", s, actor);
        }
        if (!config().APP_URL.startsWith("https://")) return json({ error: "APP_URL must be https:// for Telegram webhooks" }, 400);
        await setWebhook(`${config().APP_URL}/api/telegram/webhook`, s);
        await audit(actor, "telegram.webhook_set", null);
        return json({ ok: true });
      }
      case "limits": {
        const cat = String(b.category) as SpendCategory;
        if (!["ads", "generation", "llm"].includes(cat)) return json({ error: "bad" }, 400);
        const cents = (v: unknown) => Math.round(Number(v) * 100);
        await setLimits(cat, { daily: cents(b.daily), monthly: cents(b.monthly), total: cents(b.total) }, actor);
        return json({ ok: true });
      }
      case "kill-switch": {
        const on = b.on === true || b.on === "true";
        await setSetting("kill_switch", on, actor);
        if (on) {
          const ads = await pauseAll("owner kill switch", actor).catch((e) => ({ error: String(e) }));
          await queue("generation").pause();
          return json({ ok: true, ads });
        }
        await queue("generation").resume();
        return json({ ok: true });
      }
      case "autopublish": {
        await setSetting("autopublish_instagram", b.on === true || b.on === "true", actor);
        return json({ ok: true });
      }
      case "content-add": {
        const kind = b.kind === "post" ? "post" : "reel";
        const caption = String(b.caption ?? "").trim();
        const media = String(b.media ?? "").trim();
        if (!caption || caption.length > 2200) return json({ error: "caption: 1-2200 characters" }, 400);
        if (!/^(https:\/\/|\/)/.test(media)) return json({ error: "media: https URL or /ig/file" }, 400);
        const at = b.at ? new Date(`${b.at}:00+05:00`) : new Date();
        if (isNaN(at.getTime())) return json({ error: "bad time" }, 400);
        const r = await one(
          `INSERT INTO content_posts(kind, lang, caption, asset_url, title, scheduled_for, status) VALUES ($1,'ru+uz',$2,$3,$4,$5,'approved') RETURNING id`,
          [kind, caption, media, String(b.title ?? "").slice(0, 120) || null, at],
        );
        await audit(actor, "content.add", r!.id, { kind, media, at });
        return json({ ok: true });
      }
      case "content-now":
        await q(`UPDATE content_posts SET scheduled_for=now(), next_try_at=NULL WHERE id=$1 AND status='approved'`, [String(b.id)]);
        await queue("publisher").add("run", {}, { removeOnComplete: 100, removeOnFail: 100 });
        await audit(actor, "content.now", String(b.id));
        return json({ ok: true });
      case "content-cancel":
        await q(`UPDATE content_posts SET status='cancelled', updated_at=now() WHERE id=$1 AND status IN ('approved','draft','failed')`, [String(b.id)]);
        await audit(actor, "content.cancel", String(b.id));
        return json({ ok: true });
      case "content-retry":
        await q(`UPDATE content_posts SET status='approved', attempts=0, next_try_at=NULL, error=NULL, container_id=NULL, updated_at=now() WHERE id=$1 AND status IN ('failed','cancelled')`, [String(b.id)]);
        await audit(actor, "content.retry", String(b.id));
        return json({ ok: true });
      case "payme-mode": {
        const live = b.mode === "live";
        if (live) {
          if (b.confirm !== "ВКЛЮЧИТЬ") return json({ error: "type ВКЛЮЧИТЬ to confirm" }, 400);
          if (!(await getSecret("payme_live_key"))) return json({ error: "Payme LIVE key is not set" }, 400);
          const sandboxOk = await one(`SELECT 1 FROM payme_transactions WHERE mode='test' AND state=2`);
          if (!sandboxOk) return json({ error: "complete at least one successful sandbox payment first" }, 400);
        }
        await setSetting("payme_mode", live ? "live" : "test", actor);
        return json({ ok: true });
      }
      case "commercial-mode": {
        const on = b.on === true || b.on === "true";
        if (on && b.confirm !== "ЗАПУСК") return json({ error: "type ЗАПУСК to confirm" }, 400);
        await setSetting("commercial_mode", on, actor);
        if (!on) await pauseAll("commercial mode off", actor).catch(() => {});
        return json({ ok: true });
      }
      case "price":
        await setPrice(String(b.code), Number(b.price), actor);
        return json({ ok: true });
      case "refund": {
        const decision = b.decision === "approve" ? "approved" : "rejected";
        await q(`UPDATE refunds SET status=$2, decided_by=$3 WHERE id=$1 AND status='requested'`, [b.id, decision, actor]);
        await audit(actor, `refund.${decision}`, b.id);
        return json({ ok: true });
      }
      case "card-decision": {
        const { decideCardPayment } = await import("@/lib/payments/card");
        const p = await decideCardPayment(String(b.id), b.decision === "confirm" ? "confirm" : "reject", actor);
        return json({ ok: true, status: p.status });
      }
      case "card-refund-done": {
        // Owner returned a card transfer manually; close the refund and the order.
        const r = await one<{ order_id: string }>(
          `SELECT r.order_id FROM refunds r JOIN card_payments cp ON cp.order_id=r.order_id AND cp.status='confirmed' WHERE r.id=$1 AND r.status='approved'`,
          [b.id],
        );
        if (!r) return json({ error: "bad state" }, 400);
        const { tx } = await import("@/lib/db");
        const { transition } = await import("@/lib/orders");
        await tx(async (c) => {
          await q(`UPDATE refunds SET status='done' WHERE id=$1`, [b.id], c);
          await transition(c, r.order_id, "refunded", actor, { method: "card" });
        });
        return json({ ok: true });
      }
      case "resolve-escalation":
        await q(`UPDATE escalations SET status='resolved' WHERE id=$1`, [b.id]);
        await audit(actor, "escalation.resolve", b.id);
        return json({ ok: true });
      case "regenerate": {
        const o = await one<{ status: string }>(`SELECT status FROM orders WHERE id=$1`, [b.id]);
        if (!o || !["qa_failed", "paid", "delivered"].includes(o.status)) return json({ error: "bad state" }, 400);
        if (o.status === "delivered") await q(`UPDATE orders SET status='qa_failed' WHERE id=$1`, [b.id]);
        await enqueueGeneration(String(b.id), `admin-${Date.now()}`);
        await audit(actor, "order.regenerate", b.id);
        return json({ ok: true });
      }
      case "ads-draft":
        return json({ variants: await draftAdCopy(String(b.hypothesis), b.lang === "uz" ? "uz" : "ru") });
      case "ads-create": {
        const file = b.image as File | undefined;
        if (!(file instanceof File) || file.size === 0) return json({ error: "creative image required" }, 400);
        const id = await createPausedCampaign({
          hypothesis: String(b.hypothesis),
          lang: b.lang === "uz" ? "uz" : "ru",
          dailyBudgetCents: Math.round(Number(b.daily) * 100),
          creatives: [{ format: "image", headline: String(b.headline).slice(0, 40), body: String(b.body).slice(0, 300), imageBytes: Buffer.from(await file.arrayBuffer()) }],
        });
        return json({ ok: true, id });
      }
      case "ads-activate":
        await activate(String(b.id), actor);
        return json({ ok: true });
      case "ads-pause":
        await pause(String(b.id), "owner", actor, b.final === true);
        return json({ ok: true });
    }
    return json({ error: "unknown action" }, 404);
  } catch (e: any) {
    if (e?.message && !(e instanceof TypeError)) {
      const r = errorResponse(e);
      if (r.status !== 500) return r;
      return json({ error: e.message }, 400);
    }
    return errorResponse(e);
  }
}

async function verifyIntegration(name: string): Promise<{ ok: boolean; detail: string }> {
  try {
    if (name === "claude") {
      const { claude, MODEL } = await import("@/lib/ai/claude");
      const m = await (await claude()).models.retrieve(MODEL);
      await markVerified("anthropic_api_key", null);
      return { ok: true, detail: `доступна модель ${m.display_name}` };
    }
    if (name === "telegram") {
      const { getMe } = await import("@/lib/telegram/api");
      const me = await getMe();
      await markVerified("telegram_bot_token", null);
      return { ok: true, detail: `бот @${me.username}` };
    }
    if (name === "meta") {
      const a = await verifyAccount();
      await markVerified("meta_access_token", null);
      return { ok: true, detail: `рекламный аккаунт «${a.name}», валюта ${a.currency}, статус ${a.account_status}` };
    }
    if (name === "imagegen") {
      const has = await getSecret("imagegen_api_key");
      return has
        ? { ok: true, detail: "ключ сохранён; fal.ai не даёт бесплатного тестового вызова — проверка произойдёт на первом заказе (стоимость в пределах лимита генерации)" }
        : { ok: false, detail: "ключ не задан" };
    }
    if (name === "payme") {
      const ok = await one(`SELECT 1 FROM audit_log WHERE actor='payme' LIMIT 1`);
      return ok ? { ok: true, detail: "Payme уже обращался к серверу с верным ключом" } : { ok: false, detail: "ждём первый запрос от Payme: укажите URL в кабинете и запустите тест в песочнице" };
    }
    return { ok: false, detail: "unknown integration" };
  } catch (e: any) {
    const map: Record<string, string> = { claude: "anthropic_api_key", telegram: "telegram_bot_token", meta: "meta_access_token" };
    if (map[name]) await markVerified(map[name] as SecretName, e.message);
    return { ok: false, detail: e.message };
  }
}
