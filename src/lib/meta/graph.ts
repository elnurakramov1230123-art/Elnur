import { config } from "../config";
import { requireSecret } from "../secrets";

export class GraphError extends Error {
  constructor(message: string, public status: number, public body: unknown) {
    super(message);
  }
}

let fetchImpl: typeof fetch = (...a) => fetch(...a);
/** Tests only. */
export function setGraphFetch(f: typeof fetch) {
  fetchImpl = f;
}

export async function graph<T = any>(path: string, opts: { method?: "GET" | "POST" | "DELETE"; params?: Record<string, unknown>; form?: FormData } = {}): Promise<T> {
  const token = await requireSecret("meta_access_token");
  const url = new URL(`https://graph.facebook.com/${config().META_GRAPH_VERSION}/${path.replace(/^\//, "")}`);
  const method = opts.method ?? "GET";
  let body: BodyInit | undefined;
  if (method === "GET") {
    for (const [k, v] of Object.entries(opts.params ?? {})) url.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
    url.searchParams.set("access_token", token);
  } else if (opts.form) {
    opts.form.append("access_token", token);
    body = opts.form;
  } else {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.params ?? {})) p.set(k, typeof v === "string" ? v : JSON.stringify(v));
    p.set("access_token", token);
    body = p;
  }
  const res = await fetchImpl(url, { method, body });
  const json = (await res.json().catch(() => ({}))) as any;
  if (!res.ok || json.error) throw new GraphError(json.error?.message ?? `graph ${res.status}`, res.status, json.error);
  return json as T;
}
