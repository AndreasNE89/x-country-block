import { describe, expect, it, vi } from "vitest";
import { createPurchaseVerifier } from "../src/background/verify-purchase.ts";
import { hasPurchaseConsent, requestPurchaseConsent } from "../src/shared/data-consent.ts";
import {
  SESSION_KEY,
  VERIFY_CONSENT_TEXT,
  VERIFY_DENIED_TEXT,
  VERIFY_STATE_KEY,
  verifyNote,
  verifyStatusOf,
} from "../src/shared/verify.ts";

const SID = "cs_live_a1B2c3";
const QUERY = { data_collection: ["financialAndPaymentInfo"] };

function permissions(granted: boolean | Error) {
  const answer = async () => {
    if (granted instanceof Error) throw granted;
    return granted;
  };
  return { contains: vi.fn(answer), request: vi.fn(answer) };
}

function memoryStorage(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial };
  return {
    data,
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]))),
    set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(data, items)),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const key of [keys].flat()) delete data[key];
    }),
  };
}

describe("purchase data consent", () => {
  it("should always allow the check on Chrome without touching permissions", async () => {
    const perms = permissions(false);
    expect(await hasPurchaseConsent(perms, false)).toBe(true);
    expect(await requestPurchaseConsent(perms, false)).toBe(true);
    expect(perms.contains).not.toHaveBeenCalled();
    expect(perms.request).not.toHaveBeenCalled();
  });

  it("should ask Firefox for financialAndPaymentInfo data collection", async () => {
    const perms = permissions(true);
    expect(await hasPurchaseConsent(perms, true)).toBe(true);
    expect(perms.contains).toHaveBeenCalledWith(QUERY);
    expect(await requestPurchaseConsent(perms, true)).toBe(true);
    expect(perms.request).toHaveBeenCalledWith(QUERY);
  });

  it("should call request synchronously so Firefox still sees the click", () => {
    const perms = permissions(true);
    void requestPurchaseConsent(perms, true);
    expect(perms.request).toHaveBeenCalledTimes(1);
  });

  it("should treat a refusal, an error or a missing API as no consent on Firefox", async () => {
    expect(await hasPurchaseConsent(permissions(false), true)).toBe(false);
    expect(await requestPurchaseConsent(permissions(false), true)).toBe(false);
    expect(await hasPurchaseConsent(permissions(new Error("unknown key")), true)).toBe(false);
    expect(await requestPurchaseConsent(permissions(new Error("not user input")), true)).toBe(false);
    expect(await hasPurchaseConsent(undefined, true)).toBe(false);
    expect(await requestPurchaseConsent({}, true)).toBe(false);
  });
});

describe("createPurchaseVerifier with a consent gate", () => {
  it("should keep the session and send nothing while consent is missing", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn();
    const verify = createPurchaseVerifier({
      storage,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      allowed: async () => false,
    });
    expect(await verify(SID)).toBe("consent");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(storage.data[SESSION_KEY]).toBe(SID);
    expect(storage.data[VERIFY_STATE_KEY]).toBe("consent");
    expect(storage.data.onlyShowPaid).toBeUndefined();
  });

  it("should treat a failing gate as no consent", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn();
    const verify = createPurchaseVerifier({
      storage,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      allowed: async () => Promise.reject(new Error("boom")),
    });
    expect(await verify(SID)).toBe("consent");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("should verify once consent is granted", async () => {
    const storage = memoryStorage();
    let granted = false;
    const fetchImpl = vi.fn(async () => Response.json({ status: "paid" }));
    const verify = createPurchaseVerifier({
      storage,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      allowed: async () => granted,
    });
    expect(await verify(SID)).toBe("consent");
    granted = true;
    expect(await verify(SID)).toBe("paid");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(storage.data.onlyShowPaid).toBe(true);
  });

  it("should never ask an unlocked user for consent", async () => {
    const storage = memoryStorage({ onlyShowPaid: true });
    const allowed = vi.fn(async () => false);
    expect(await createPurchaseVerifier({ storage, allowed })(SID)).toBe("paid");
    expect(allowed).not.toHaveBeenCalled();
  });

  it("should not let the Worker answer consent", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn(async () => Response.json({ status: "consent" }));
    expect(await createPurchaseVerifier({ storage, fetchImpl: fetchImpl as unknown as typeof fetch })(SID)).toBe("retry");
  });
});

describe("consent popup line", () => {
  it("should offer Confirm your purchase, and explain a refusal", () => {
    expect(verifyStatusOf({ status: "consent" })).toBe("consent");
    expect(verifyNote("consent", false)).toEqual({ text: VERIFY_CONSENT_TEXT, retry: false, dismiss: true, confirm: true });
    expect(verifyNote("consent", false, true)?.text).toBe(VERIFY_DENIED_TEXT);
    expect(verifyNote("consent", true)).toBeNull();
    expect(VERIFY_DENIED_TEXT).toContain("can't be confirmed without sending the purchase code");
  });
});
