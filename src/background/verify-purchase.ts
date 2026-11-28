import {
  INSTALL_ID_KEY,
  isInstallId,
  newInstallId,
  requestVerify,
  SESSION_KEY,
  VERIFY_STATE_KEY,
  type VerifyStatus,
} from "../shared/verify.ts";

type Storage = Pick<ChromeStorageLocalLike, "get" | "set" | "remove">;
type ChromeStorageLocalLike = {
  get: (keys: string[]) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string | string[]) => Promise<void>;
};

export type PurchaseVerifierDeps = {
  storage: Storage;
  fetchImpl?: typeof fetch;
  newId?: () => string;
  /**
   * Whether the purchase code may be sent now (the Firefox data-collection permission).
   * When it answers false the session is kept, the state becomes "consent" and nothing is
   * sent; the popup asks for the permission and checks again. Defaults to always allowed.
   */
  allowed?: () => Promise<boolean>;
};

/**
 * Verifies a Checkout Session with the tamis-verify Worker and unlocks Focus mode only when
 * it answers "paid". Anyone who already has the unlock keeps it and is never checked again.
 */
export function createPurchaseVerifier(deps: PurchaseVerifierDeps): (sessionId: string) => Promise<VerifyStatus> {
  const { storage } = deps;
  const inflight = new Map<string, Promise<VerifyStatus>>();
  let installId: Promise<string> | null = null;
  // A check cut off when the browser stopped the background script leaves "checking"
  // behind; it becomes a retry before any new check starts.
  const ready = clearStaleCheck(storage).catch(() => undefined);

  function loadInstallId(): Promise<string> {
    installId ??= (async () => {
      const stored = (await storage.get([INSTALL_ID_KEY]))[INSTALL_ID_KEY];
      if (isInstallId(stored)) return stored;
      const fresh = (deps.newId ?? newInstallId)();
      await storage.set({ [INSTALL_ID_KEY]: fresh });
      return fresh;
    })().catch((error: unknown) => {
      installId = null;
      throw error;
    });
    return installId;
  }

  async function run(sessionId: string): Promise<VerifyStatus> {
    await ready;
    const stored = await storage.get(["onlyShowPaid"]);
    if (stored.onlyShowPaid === true) {
      await storage.remove([VERIFY_STATE_KEY]).catch(() => undefined);
      return "paid";
    }
    const allowed = deps.allowed ? await deps.allowed().catch(() => false) : true;
    if (!allowed) {
      await storage.set({ [SESSION_KEY]: sessionId, [VERIFY_STATE_KEY]: "consent" });
      return "consent";
    }
    await storage.set({ [SESSION_KEY]: sessionId, [VERIFY_STATE_KEY]: "checking" });
    let status: VerifyStatus;
    try {
      status = await requestVerify(sessionId, await loadInstallId(), deps.fetchImpl);
    } catch {
      status = "retry";
    }
    if (status === "paid") {
      await storage.set({ onlyShowPaid: true });
      await storage.remove([VERIFY_STATE_KEY]);
    } else {
      await storage.set({ [VERIFY_STATE_KEY]: status });
    }
    return status;
  }

  return (sessionId) => {
    let pending = inflight.get(sessionId);
    if (!pending) {
      pending = run(sessionId)
        .catch((): VerifyStatus => "retry")
        .finally(() => inflight.delete(sessionId));
      inflight.set(sessionId, pending);
    }
    return pending;
  };
}

async function clearStaleCheck(storage: Storage): Promise<void> {
  const stored = await storage.get([VERIFY_STATE_KEY]);
  if (stored[VERIFY_STATE_KEY] === "checking") await storage.set({ [VERIFY_STATE_KEY]: "retry" });
}
