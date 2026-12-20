import { NextResponse } from "next/server";
import { handleRpc } from "@/lib/payments/payme";

// Payme Merchant API endpoint. Register https://<domain>/api/payme in the Payme Business cabinet.
export async function POST(req: Request) {
  const body = await req.text();
  const res = await handleRpc(body.slice(0, 100_000), req.headers.get("authorization"));
  return NextResponse.json(res, { status: 200 });
}
