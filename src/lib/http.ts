import { CardError } from "./payments/card";
import { NextResponse } from "next/server";
import { config } from "./config";
import { OrderError } from "./orders";
import { UploadError } from "./storage";
import { SpendBlocked } from "./spend";
import { IntegrationNotConfigured } from "./secrets";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });

/** Reject cross-site state-changing requests (CSRF defence in depth on top of SameSite cookies). */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true; // same-origin fetch from older browsers / server-side callers
  try {
    const app = new URL(config().APP_URL);
    const o = new URL(origin);
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    return o.host === app.host || o.host === host;
  } catch {
    return false;
  }
}

export function errorResponse(e: unknown) {
  if (e instanceof CardError) return json({ error: e.code }, e.code === "not_configured" ? 503 : 409);
  if (e instanceof OrderError) return json({ error: e.code }, e.code === "not_found" ? 404 : 409);
  if (e instanceof UploadError) return json({ error: `upload_${e.reason}` }, 400);
  if (e instanceof SpendBlocked) return json({ error: "spend_blocked", reason: e.reason }, 409);
  if (e instanceof IntegrationNotConfigured) return json({ error: "not_configured", integration: e.secret }, 503);
  console.error(e);
  return json({ error: "internal" }, 500);
}

export function clientIp(req: Request) {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
}
