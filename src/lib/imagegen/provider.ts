import { getSecret, requireSecret } from "../secrets";

// Image generation provider. Default: Google's Nano Banana Pro through fal.ai
// (endpoint fal-ai/nano-banana-pro/edit, ~$0.15/image at 1K-2K, per fal.ai docs Dec 2026).
// Claude is NOT used to generate images.

export type GenInput = { prompt: string; images: { data: Buffer; mime: string }[]; numImages: number; aspectRatio?: string };
export type GenOutput = { images: { data: Buffer; mime: string }[]; providerRequestId: string };

export interface ImageProvider {
  name: string;
  costPerImageCents(): Promise<number>;
  generate(input: GenInput, signal?: AbortSignal): Promise<GenOutput>;
}

export class ProviderError extends Error {
  constructor(message: string, public retryable: boolean) {
    super(message);
  }
}

const FAL_QUEUE = "https://queue.fal.run";

export class FalProvider implements ImageProvider {
  name = "fal";
  constructor(private fetchImpl: typeof fetch = fetch, private pollMs = 2000, private timeoutMs = 5 * 60_000) {}

  async costPerImageCents() {
    const v = Number(await getSecret("imagegen_cost_cents"));
    return Number.isFinite(v) && v > 0 ? Math.ceil(v) : 15;
  }

  async generate(input: GenInput, signal?: AbortSignal): Promise<GenOutput> {
    const key = await requireSecret("imagegen_api_key");
    const model = (await getSecret("imagegen_model")) || "fal-ai/nano-banana-pro/edit";
    const headers = { Authorization: `Key ${key}`, "Content-Type": "application/json" };
    const body = {
      prompt: input.prompt,
      image_urls: input.images.map((i) => `data:${i.mime};base64,${i.data.toString("base64")}`),
      num_images: Math.min(4, Math.max(1, input.numImages)),
      aspect_ratio: input.aspectRatio ?? "4:5",
      output_format: "jpeg",
      resolution: "2K",
    };
    const sub = await this.fetchImpl(`${FAL_QUEUE}/${model}`, { method: "POST", headers, body: JSON.stringify(body), signal });
    if (!sub.ok) throw new ProviderError(`submit ${sub.status}: ${(await sub.text()).slice(0, 300)}`, sub.status >= 500 || sub.status === 429);
    const { request_id, status_url, response_url } = (await sub.json()) as any;
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      if (Date.now() > deadline) throw new ProviderError("timeout", true);
      await new Promise((r) => setTimeout(r, this.pollMs));
      const st = await this.fetchImpl(status_url, { headers, signal });
      if (!st.ok) {
        if (st.status >= 500) continue;
        throw new ProviderError(`status ${st.status}`, false);
      }
      const s = (await st.json()) as any;
      if (s.status === "COMPLETED") {
        if (s.error) throw new ProviderError(`model error: ${s.error_type ?? ""} ${s.error}`, false);
        break;
      }
    }
    const res = await this.fetchImpl(response_url, { headers, signal });
    if (!res.ok) throw new ProviderError(`result ${res.status}`, res.status >= 500);
    const out = (await res.json()) as any;
    const images: GenOutput["images"] = [];
    for (const img of out.images ?? []) {
      const r = await this.fetchImpl(img.url, { signal });
      if (!r.ok) throw new ProviderError(`download ${r.status}`, true);
      images.push({ data: Buffer.from(await r.arrayBuffer()), mime: img.content_type ?? "image/jpeg" });
    }
    if (images.length === 0) throw new ProviderError("no images returned", true);
    return { images, providerRequestId: request_id };
  }
}

let provider: ImageProvider = new FalProvider();
export function imageProvider() {
  return provider;
}
/** Tests only. */
export function setImageProvider(p: ImageProvider) {
  provider = p;
}
