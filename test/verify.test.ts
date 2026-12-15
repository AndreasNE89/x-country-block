import { afterEach, describe, expect, it, vi } from "vitest";
import { createPurchaseVerifier } from "../src/background/verify-purchase.ts";
import { STRIPE_SUCCESS_PATH } from "../src/shared/stripe.ts";
import {
  INSTALL_ID_KEY,
  isInstallId,
  isVerifyMessage,
  newInstallId,
  parseSessionInput,
  requestVerify,
  SESSION_KEY,
  VERIFY_CHECKING_TEXT,
  VERIFY_LIMIT_TEXT,
  VERIFY_MESSAGE,
  VERIFY_RETRY_TEXT,
  VERIFY_STATE_KEY,
  VERIFY_URL,
  verifyNote,
  verifyStatusOf,
} from "../src/shared/verify.ts";

const SID = "cs_live_a1B2c3";

describe("verify helpers", () => {
  it("should make URL-safe install ids the server accepts", () => {
    const id = newInstallId();
    expect(id).toHaveLength(32);
    expect(isInstallId(id)).toBe(true);
    expect(newInstallId()).not.toBe(id);
    expect(newInstallId(new Uint8Array(24).fill(255))).toBe("_".repeat(32));
  });

  it("should read a pasted code or a whole thank-you page address", () => {
    expect(parseSessionInput(`  ${SID}\n`)).toBe(SID);
    expect(parseSessionInput(`${STRIPE_SUCCESS_PATH}?session_id=${SID}`)).toBe(SID);
    expect(parseSessionInput("cs_live_")).toBeNull();
    expect(parseSessionInput("hello")).toBeNull();
    expect(parseSessionInput(`${STRIPE_SUCCESS_PATH}?paid=1`)).toBeNull();
  });

  it("should only accept verify messages with a well-formed id", () => {
    expect(isVerifyMessage({ type: VERIFY_MESSAGE, sessionId: SID })).toBe(true);
    expect(isVerifyMessage({ type: VERIFY_MESSAGE, sessionId: "cs_x" })).toBe(false);
    expect(isVerifyMessage({ type: "xcb-stripe-paid" })).toBe(false);
  });

  it("should treat anything but a known status as retry", () => {
    expect(verifyStatusOf({ status: "paid" })).toBe("paid");
    expect(verifyStatusOf({ status: "limit" })).toBe("limit");
    expect(verifyStatusOf({ status: "unpaid" })).toBe("unpaid");
    expect(verifyStatusOf({ status: "granted" })).toBe("retry");
    expect(verifyStatusOf(null)).toBe("retry");
  });

  it("should tell a buyer at the device limit where to get a device moved", () => {
    // The paid page says whom to email; the popup, where a Restore hits the limit, did not.
    expect(VERIFY_LIMIT_TEXT).toContain("hakka_kanon@live.no");
  });

  it("should choose the popup line, and never show one over an unlock", () => {
    expect(verifyNote("retry", false)).toEqual({ text: VERIFY_RETRY_TEXT, retry: true, dismiss: true });
    expect(verifyNote("limit", false)).toEqual({ text: VERIFY_LIMIT_TEXT, retry: false, dismiss: true });
    expect(verifyNote("checking", false)?.text).toBe(VERIFY_CHECKING_TEXT);
    expect(verifyNote("retry", true)).toBeNull();
    expect(verifyNote(null, false)).toBeNull();
    expect(VERIFY_RETRY_TEXT).toBe("Couldn't confirm payment yet — retry");
  });
});

describe("requestVerify", () => {
  it("should send only the session id and install id", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ status: "paid" }));
    expect(await requestVerify(SID, "install-aaaaaaaaaaaa", fetchImpl as unknown as typeof fetch)).toBe("paid");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(VERIFY_URL);
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    expect(JSON.parse(String(init.body))).toEqual({ session_id: SID, install_id: "install-aaaaaaaaaaaa" });
  });

  it("should answer retry on a network error or junk", async () => {
    const down = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await requestVerify(SID, "install-aaaaaaaaaaaa", down as unknown as typeof fetch)).toBe("retry");
    const junk = vi.fn(async () => new Response("<html>", { status: 502 }));
    expect(await requestVerify(SID, "install-aaaaaaaaaaaa", junk as unknown as typeof fetch)).toBe("retry");
  });
});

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

describe("createPurchaseVerifier", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should create one install id, keep it, and unlock on paid", async () => {
    const storage = memoryStorage();
    const fetchImpl = vi.fn(async () => Response.json({ status: "paid" }));
    const verify = createPurchaseVerifier({ storage, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await verify(SID)).toBe("paid");
    const id = storage.data[INSTALL_ID_KEY];
    expect(isInstallId(id)).toBe(true);
    expect(storage.data.onlyShowPaid).toBe(true);
    expect(storage.data[SESSION_KEY]).toBe(SID);
    expect(storage.data[VERIFY_STATE_KEY]).toBeUndefined();
    await createPurchaseVerifier({ storage, fetchImpl: fetchImpl as unknown as typeof fetch })(
      "cs_live_other1",
    );
    expect(storage.data[INSTALL_ID_KEY]).toBe(id);
  });

  it("should keep the session for a retry and never unlock on retry, limit or unpaid", async () => {
    for (const status of ["retry", "limit", "unpaid"] as const) {
      const storage = memoryStorage();
      const fetchImpl = vi.fn(async () => Response.json({ status }));
      expect(await createPurchaseVerifier({ storage, fetchImpl: fetchImpl as unknown as typeof fetch })(SID)).toBe(status);
      expect(storage.data.onlyShowPaid).toBeUndefined();
      expect(storage.data[VERIFY_STATE_KEY]).toBe(status);
      expect(storage.data[SESSION_KEY]).toBe(SID);
    }
  });

  it("should never re-verify or revoke someone who already has the unlock", async () => {
    const storage = memoryStorage({ onlyShowPaid: true });
    const fetchImpl = vi.fn();
    expect(await createPurchaseVerifier({ storage, fetchImpl: fetchImpl as unknown as typeof fetch })(SID)).toBe("paid");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(storage.data.onlyShowPaid).toBe(true);
  });

  it("should share one request between the page and the popup", async () => {
    const storage = memoryStorage();
    let answer = (_: Response) => undefined as void;
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => (answer = resolve)));
    const verify = createPurchaseVerifier({ storage, fetchImpl: fetchImpl as unknown as typeof fetch });
    const first = verify(SID);
    const second = verify(SID);
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    answer(Response.json({ status: "paid" }));
    expect(await Promise.all([first, second])).toEqual(["paid", "paid"]);
  });

  it("should turn a check cut off by a restart into a retry", async () => {
    const storage = memoryStorage({ [VERIFY_STATE_KEY]: "checking", [SESSION_KEY]: SID });
    createPurchaseVerifier({ storage });
    await vi.waitFor(() => expect(storage.data[VERIFY_STATE_KEY]).toBe("retry"));
  });
});
