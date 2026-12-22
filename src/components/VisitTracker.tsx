"use client";
import { useEffect } from "react";
export default function VisitTracker({ step = "visit" }: { step?: string }) {
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const utm: Record<string, string> = {};
    for (const k of ["utm_source", "utm_campaign", "utm_medium", "utm_content"]) {
      const v = p.get(k);
      if (v) utm[k.replace("utm_", "")] = v.slice(0, 100);
    }
    if (Object.keys(utm).length) sessionStorage.setItem("utm", JSON.stringify(utm));
    let sid = localStorage.getItem("sid");
    if (!sid) {
      sid = crypto.randomUUID();
      localStorage.setItem("sid", sid);
    }
    fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step, sid, utm: JSON.parse(sessionStorage.getItem("utm") ?? "{}") }) }).catch(() => {});
  }, [step]);
  return null;
}
