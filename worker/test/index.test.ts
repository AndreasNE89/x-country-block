// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { allowedOrigin, createHandler, createRateLimiter, RATE_LIMIT } from "../src/index.ts";

const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const ENV = { STRIPE_KEY: "rk_test_x", PAYMENT_LINK_ID: "plink_1Abc" };
const BODY = JSON.stringify({ session_id: "cs_test_abc123", install_id: "install-aaaaaaaaaaaa" });

function stripeSession(overrides: Record<string, unknown> = {}) {
  return {
    id: "cs_test_abc123",
    status: "complete",
    payment_status: "paid",
    payment_link: "plink_1Abc",
    metadata: {},
    ...overrides,
  };
}

function post(origin: string | null, body = BODY, ip = "198.51.100.7") {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": ip };
  if (origin) headers.origin = origin;
  return new Request("https://tamis-verify.example/verify", { method: "POST", headers, body });
}

describe("allowedOrigin", () => {
  it("should allow only extension origins", () => {
    expect(allowedOrigin(ORIGIN)).toBe(ORIGIN);
    expect(allowedOrigin("moz-extension://0b1c2d3e-aaaa-bbbb-cccc-1234567890ab")).not.toBeNull();
    expect(allowedOrigin("https://evil.example")).toBeNull();
    expect(allowedOrigin("chrome-extension://abc/path")).toBeNull();
    expect(allowedOrigin(null)).toBeNull();
  });
});

describe("worker fetch", () => {
  it("should answer the preflight for extensions and refuse it for web pages", async () => {
    const handle = createHandler();
    const ok = await handle(
      new Request("https://tamis-verify.example/verify", { method: "OPTIONS", headers: { origin: ORIGIN } }),
      ENV,
    );
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(ok.headers.get("access-control-allow-headers")).toBe("content-type");
    const web = await handle(
      new Request("https://tamis-verify.example/verify", { method: "OPTIONS", headers: { origin: "https://x.com" } }),
      ENV,
    );
    expect(web.status).toBe(403);
    expect(web.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("should verify a paid session end to end and send CORS headers", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return Response.json(stripeSession({ metadata: { tamis_devices: "install-aaaaaaaaaaaa", tamis_rev: "1" } }));
      }
      return Response.json(stripeSession());
    });
    const handle = createHandler({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const response = await handle(post(ORIGIN), ENV);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "paid" });
    expect(response.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("should refuse requests without an extension origin, bad JSON, and other paths", async () => {
    const handle = createHandler({ fetchImpl: vi.fn() as unknown as typeof fetch });
    expect((await handle(post(null), ENV)).status).toBe(403);
    expect((await handle(post("https://evil.example"), ENV)).status).toBe(403);
    const bad = await handle(post(ORIGIN, "{nope"), ENV);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ status: "unpaid" });
    expect((await handle(new Request("https://tamis-verify.example/"), ENV)).status).toBe(404);
  });

  it("should rate-limit one IP and answer retry", async () => {
    const fetchImpl = vi.fn(async () => Response.json(stripeSession({ status: "open" })));
    const handle = createHandler({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => 1000 });
    for (let i = 0; i < RATE_LIMIT; i += 1) expect((await handle(post(ORIGIN), ENV)).status).toBe(200);
    const limited = await handle(post(ORIGIN), ENV);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ status: "retry" });
    expect((await handle(post(ORIGIN, BODY, "203.0.113.9"), ENV)).status).toBe(200);
  });
});

describe("createRateLimiter", () => {
  it("should reset after the window", () => {
    const allow = createRateLimiter(2, 100);
    expect([allow("ip", 0), allow("ip", 1), allow("ip", 2)]).toEqual([true, true, false]);
    expect(allow("ip", 100)).toBe(true);
  });
});
