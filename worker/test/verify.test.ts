// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  bumpRevMetadata,
  claimKey,
  DEVICES_KEY,
  handleVerify,
  isPaidSession,
  parseVerifyRequest,
  redeemDevice,
  REV_KEY,
  sessionRev,
  stripeRestApi,
  type CheckoutSession,
  type ClaimResult,
  type StripeApi,
} from "../src/verify.ts";

const LINK = "plink_1Abc";
const SID = "cs_live_a1B2c3";
const A = "install-aaaaaaaaaaaa";
const B = "install-bbbbbbbbbbbb";

function paid(metadata: Record<string, string> = {}): CheckoutSession {
  return { id: SID, mode: "payment", status: "complete", payment_status: "paid", payment_link: LINK, metadata };
}

/** An in-memory Stripe that honors idempotency keys the way the real one does. */
function fakeStripe(initial: CheckoutSession | undefined) {
  let session = initial ? structuredClone(initial) : undefined;
  const used = new Map<string, string>();
  const api: StripeApi & { claims: number } = {
    claims: 0,
    getSession: vi.fn(async () => (session ? structuredClone(session) : undefined)),
    claim: vi.fn(async (_id: string, metadata: Record<string, string>, key: string): Promise<ClaimResult> => {
      api.claims += 1;
      const params = JSON.stringify(metadata);
      const before = used.get(key);
      if (before !== undefined) return before === params ? { kind: "unconfirmed" } : { kind: "key_used" };
      used.set(key, params);
      session = { ...session!, metadata: { ...session!.metadata, ...metadata } };
      return { kind: "stored", session: structuredClone(session) };
    }),
  };
  return { api, current: () => session };
}

const noWait = async () => undefined;

describe("parseVerifyRequest", () => {
  it("should accept well-formed ids only", () => {
    expect(parseVerifyRequest({ session_id: SID, install_id: A })).toEqual({ sessionId: SID, installId: A });
    expect(parseVerifyRequest({ session_id: "cs_test_abc123", install_id: "a".repeat(64) })).not.toBeNull();
    for (const bad of [
      null,
      "x",
      { session_id: SID },
      { session_id: "cs_abc", install_id: A },
      { session_id: "cs_live_a_b", install_id: A },
      { session_id: "{CHECKOUT_SESSION_ID}", install_id: A },
      { session_id: SID, install_id: "short" },
      { session_id: SID, install_id: "a".repeat(65) },
      { session_id: SID, install_id: "has space in it!!" },
    ]) {
      expect(parseVerifyRequest(bad)).toBeNull();
    }
  });
});

describe("isPaidSession", () => {
  it("should need complete, paid and our Payment Link", () => {
    expect(isPaidSession(paid(), LINK)).toBe(true);
    expect(isPaidSession({ ...paid(), payment_link: { id: LINK } }, LINK)).toBe(true);
    expect(isPaidSession({ ...paid(), status: "open" }, LINK)).toBe(false);
    expect(isPaidSession({ ...paid(), payment_status: "unpaid" }, LINK)).toBe(false);
    expect(isPaidSession({ ...paid(), payment_link: "plink_other" }, LINK)).toBe(false);
    expect(isPaidSession({ ...paid(), payment_link: null }, LINK)).toBe(false);
    expect(isPaidSession({ ...paid(), mode: "subscription" }, LINK)).toBe(false);
    expect(isPaidSession(paid({ tamis_revoked: "1" }), LINK)).toBe(false);
    expect(isPaidSession(paid(), "")).toBe(false);
  });
});

describe("sessionRev", () => {
  it("should read a missing revision as 0 and refuse junk", () => {
    expect(sessionRev(paid())).toBe(0);
    expect(sessionRev(paid({ [REV_KEY]: "4" }))).toBe(4);
    expect(sessionRev(paid({ [REV_KEY]: "x" }))).toBeNull();
  });
});

describe("redeemDevice", () => {
  const redeem = (api: StripeApi, installId = A) =>
    redeemDevice({ sessionId: SID, installId, paymentLink: LINK, api, wait: noWait });

  it("should claim a slot and record it with a bumped revision", async () => {
    const stripe = fakeStripe(paid());
    expect(await redeem(stripe.api)).toBe("paid");
    expect(stripe.current()?.metadata?.[DEVICES_KEY]).toBe(A);
    expect(stripe.current()?.metadata?.[REV_KEY]).toBe("1");
    expect(stripe.api.claim).toHaveBeenCalledWith(SID, expect.any(Object), claimKey(SID, 0));
  });

  it("should answer paid again for a device that already holds a slot, without writing", async () => {
    const stripe = fakeStripe(paid({ [DEVICES_KEY]: A, [REV_KEY]: "1" }));
    expect(await redeem(stripe.api)).toBe("paid");
    expect(stripe.api.claims).toBe(0);
  });

  it("should cap the purchase at 3 devices", async () => {
    const stripe = fakeStripe(paid());
    for (const id of ["device-1111111111111", "device-2222222222222", "device-3333333333333"]) {
      expect(await redeem(stripe.api, id)).toBe("paid");
    }
    expect(await redeem(stripe.api, "device-4444444444444")).toBe("limit");
    expect(stripe.current()?.metadata?.[DEVICES_KEY]?.split(",")).toHaveLength(3);
  });

  it("should refuse unpaid, unknown or foreign sessions", async () => {
    expect(await redeem(fakeStripe(undefined).api)).toBe("unpaid");
    expect(await redeem(fakeStripe({ ...paid(), payment_status: "unpaid" }).api)).toBe("unpaid");
    expect(await redeem(fakeStripe({ ...paid(), payment_link: "plink_other" }).api)).toBe("unpaid");
  });

  it("should give the last slot to only one of two racing installs", async () => {
    const stripe = fakeStripe(paid({ [DEVICES_KEY]: "device-1111111111111,device-2222222222222", [REV_KEY]: "2" }));
    const results = await Promise.all([redeem(stripe.api, A), redeem(stripe.api, B)]);
    expect(results.sort()).toEqual(["limit", "paid"]);
    expect(stripe.current()?.metadata?.[DEVICES_KEY]?.split(",")).toHaveLength(3);
  });

  it("should never grant on a replayed body", async () => {
    // Our write landed earlier but the answer was lost; the replay is ignored and a re-read decides.
    const session = paid();
    const api: StripeApi = {
      getSession: vi
        .fn()
        .mockResolvedValueOnce(session)
        .mockResolvedValue({ ...session, metadata: { [DEVICES_KEY]: B, [REV_KEY]: "1" } }),
      claim: vi.fn(async () => ({ kind: "unconfirmed" }) as ClaimResult),
    };
    expect(await redeem(api)).toBe("retry");
  });

  it("should wait and re-read while another claim under the key is running", async () => {
    const stripe = fakeStripe(paid());
    const claim = stripe.api.claim;
    stripe.api.claim = vi.fn().mockResolvedValueOnce({ kind: "in_flight" }).mockImplementation(claim);
    expect(await redeem(stripe.api)).toBe("paid");
  });

  it("should ask for a retry when Stripe is down, a write fails, or the revision is junk", async () => {
    const down: StripeApi = { getSession: vi.fn(async () => Promise.reject(new Error("x"))), claim: vi.fn() };
    expect(await redeem(down)).toBe("retry");
    const failing: StripeApi = { getSession: vi.fn(async () => paid()), claim: vi.fn(async () => ({ kind: "failed" }) as ClaimResult) };
    expect(await redeem(failing)).toBe("retry");
    expect(await redeem(fakeStripe(paid({ [REV_KEY]: "abc" })).api)).toBe("retry");
  });
});

describe("stripeRestApi", () => {
  it("should send metadata with the idempotency key and read replays as unconfirmed", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200, headers: { "idempotent-replayed": "true" } }));
    const api = stripeRestApi("rk_test_x", fetchImpl as unknown as typeof fetch);
    expect(await api.claim(SID, { [DEVICES_KEY]: A }, "key-1")).toEqual({ kind: "unconfirmed" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.stripe.com/v1/checkout/sessions/${SID}`);
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe("key-1");
    expect(String(init.body)).toBe(`metadata%5B${DEVICES_KEY}%5D=${A}`);
  });

  it("should tell in-flight, spent and failed claims apart", async () => {
    const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      stripeRestApi("k", (async () => new Response(JSON.stringify(body), { status, headers })) as unknown as typeof fetch);
    expect(await answer(409, {}).claim(SID, {}, "k")).toEqual({ kind: "in_flight" });
    expect(await answer(400, { error: { type: "idempotency_error" } }).claim(SID, {}, "k")).toEqual({ kind: "key_used" });
    expect(await answer(500, {}, { "idempotent-replayed": "true" }).claim(SID, {}, "k")).toEqual({ kind: "key_used" });
    expect(await answer(500, {}).claim(SID, {}, "k")).toEqual({ kind: "failed" });
    expect(await answer(404, {}).getSession(SID)).toBeUndefined();
    await expect(answer(500, {}).getSession(SID)).rejects.toThrow();
  });
});

describe("handleVerify", () => {
  it("should refuse to answer until the key and a real Payment Link are configured", async () => {
    const body = { session_id: SID, install_id: A };
    expect(await handleVerify(body, { paymentLink: LINK })).toEqual({ httpStatus: 503, status: "retry" });
    expect(await handleVerify(body, { secret: "k", paymentLink: "plink_REPLACE" })).toEqual({
      httpStatus: 503,
      status: "retry",
    });
  });

  it("should reject malformed input before calling Stripe", async () => {
    const fetchImpl = vi.fn();
    const reply = await handleVerify({ session_id: "cs_x", install_id: A }, { secret: "k", paymentLink: LINK, fetchImpl });
    expect(reply).toEqual({ httpStatus: 400, status: "unpaid" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("should reject refunded Checkout Sessions via payment_intent.latest_charge and request expansion", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain("expand[]=payment_intent.latest_charge");
      return new Response(
        JSON.stringify({
          id: SID,
          mode: "payment",
          status: "complete",
          payment_status: "paid",
          payment_link: LINK,
          payment_intent: { latest_charge: { refunded: true, amount_refunded: 500 } },
        }),
        { status: 200 },
      );
    });
    const reply = await handleVerify({ session_id: SID, install_id: A }, { secret: "k", paymentLink: LINK, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(reply).toEqual({ httpStatus: 200, status: "unpaid" });
    expect(bumpRevMetadata({ id: SID, metadata: { [DEVICES_KEY]: A, [REV_KEY]: "2" } })).toEqual({
      [DEVICES_KEY]: A,
      [REV_KEY]: "3",
    });
  });

  it("should fall back to an unexpanded session lookup if the restricted key gets 403", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(paid()), { status: 200 }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const api = stripeRestApi("rk_test_x", fetchImpl as unknown as typeof fetch);
    const session = await api.getSession(SID);
    expect(session?.id).toBe(SID);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("refund check skipped"));
    warn.mockRestore();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((fetchImpl.mock.calls[0] as [string])[0]).toContain("expand[]=payment_intent.latest_charge");
    expect((fetchImpl.mock.calls[1] as [string])[0]).toBe(`https://api.stripe.com/v1/checkout/sessions/${SID}`);
  });

  it("should not claim the refund check was skipped when Stripe refuses the key outright", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => new Response("{}", { status: 403 }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const api = stripeRestApi("rk_test_x", fetchImpl as unknown as typeof fetch);
    await expect(api.getSession(SID)).rejects.toThrow("403");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("nobody can unlock"));
    warn.mockRestore();
  });
});
