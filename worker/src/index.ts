// tamis-verify: POST /verify {session_id, install_id} -> {status}.
// Only extension pages may call it from a browser (CORS); no IP or request body is stored.
import { handleVerify, type VerifyStatus } from "./verify.ts";

export type Env = {
  /** Restricted Stripe key: Checkout Sessions read + write. Set with `wrangler secret put STRIPE_KEY`. */
  STRIPE_KEY?: string;
  /** The Focus mode Payment Link id (plink_...). A var in wrangler.jsonc. */
  PAYMENT_LINK_ID?: string;
};

const EXTENSION_ORIGIN = /^(chrome-extension|moz-extension):\/\/[A-Za-z0-9-]{1,64}$/;
const MAX_BODY_BYTES = 1024;

export const RATE_LIMIT = 20;
export const RATE_WINDOW_MS = 60_000;

export const RATE_LIMIT_MAX_BUCKETS = 5000;

/**
 * Best-effort per-IP limit, per isolate. Keyed by a short hash of the IP, held in memory
 * only and dropped when the window passes: no IP is ever written anywhere.
 */
export function createRateLimiter(
  limit = RATE_LIMIT,
  windowMs = RATE_WINDOW_MS,
  maxBuckets = RATE_LIMIT_MAX_BUCKETS,
) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (ip: string, now: number): boolean => {
    const key = hashKey(ip);
    const existing = buckets.get(key);
    if (existing && existing.resetAt > now) {
      // Refresh insertion order for FIFO/LRU eviction when full.
      buckets.delete(key);
      buckets.set(key, existing);
      existing.count += 1;
      return existing.count <= limit;
    }
    if (buckets.size >= maxBuckets) {
      for (const [k, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(k);
      }
      while (buckets.size >= maxBuckets) {
        const oldest = buckets.keys().next().value;
        if (oldest === undefined) break;
        buckets.delete(oldest);
      }
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  };
}

/** FNV-1a; collisions only share a rate bucket. */
function hashKey(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

async function readBodyWithinLimit(request: Request, maxBytes: number): Promise<string | "too_large"> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    try {
      await request.body?.cancel();
    } catch {
      // ignore cancel errors
    }
    return "too_large";
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel errors
      }
      return "too_large";
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export function allowedOrigin(origin: string | null): string | null {
  return origin && EXTENSION_ORIGIN.test(origin) ? origin : null;
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

function reply(status: VerifyStatus, httpStatus: number, origin: string | null, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ status }), {
    status: httpStatus,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(origin ? corsHeaders(origin) : { vary: "Origin" }),
      ...extra,
    },
  });
}

export function createHandler(options: { fetchImpl?: typeof fetch; now?: () => number } = {}) {
  const limited = createRateLimiter();
  const now = options.now ?? Date.now;
  return async (request: Request, env: Env): Promise<Response> => {
    const url = new URL(request.url);
    const origin = allowedOrigin(request.headers.get("origin"));
    if (url.pathname !== "/verify") return new Response("Not found", { status: 404 });
    if (request.method === "OPTIONS") {
      if (!origin) return new Response(null, { status: 403, headers: { vary: "Origin" } });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "POST") return reply("unpaid", 405, origin, { allow: "POST, OPTIONS" });
    if (!origin) return reply("unpaid", 403, null);
    if (!limited(request.headers.get("cf-connecting-ip") ?? "unknown", now())) {
      return reply("retry", 429, origin, { "retry-after": "60" });
    }
    const text = await readBodyWithinLimit(request, MAX_BODY_BYTES).catch(() => "");
    if (text === "too_large") return reply("unpaid", 413, origin);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return reply("unpaid", 400, origin);
    }
    const result = await handleVerify(body, {
      secret: env.STRIPE_KEY,
      paymentLink: env.PAYMENT_LINK_ID,
      fetchImpl: options.fetchImpl,
    });
    return reply(result.status, result.httpStatus, origin);
  };
}

const handle = createHandler();

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
