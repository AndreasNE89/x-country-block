// Focus mode purchase verification: the extension side of the tamis-verify Worker
// (worker/README.md). Only the Checkout Session id and a random install id are sent.
import { isSessionId, sessionIdFromSuccessUrl } from "./stripe.ts";

export const VERIFY_URL = "https://tamis-verify.andreas-nelvik-engebretsen.workers.dev/verify";

/** Asks the background script to verify a Checkout Session id. */
export const VERIFY_MESSAGE = "xcb-verify" as const;

/** chrome.storage.local keys. None of them is a setting, so parseSettings never sees them. */
export const INSTALL_ID_KEY = "proInstallId";
/** The last Checkout Session id tried, kept so a failed check can be retried. */
export const SESSION_KEY = "proSessionId";
/** Why the last check did not unlock: shown in the popup until it succeeds or is dismissed. */
export const VERIFY_STATE_KEY = "proVerify";
export const VERIFY_KEYS = [SESSION_KEY, VERIFY_STATE_KEY] as const;

/**
 * "consent" never comes from the Worker: the Firefox build answers it, without sending
 * anything, while the user has not granted the data-collection permission (data-consent.ts).
 */
export type VerifyStatus = "paid" | "unpaid" | "limit" | "retry" | "consent";
/** What the popup shows while a purchase is not (yet) confirmed. */
export type VerifyState = "checking" | "retry" | "limit" | "unpaid" | "consent";

export type VerifyMessage = { type: typeof VERIFY_MESSAGE; sessionId: string };

export const INSTALL_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isVerifyMessage(value: unknown): value is VerifyMessage {
  if (!value || typeof value !== "object") return false;
  const record = value as { type?: unknown; sessionId?: unknown };
  return record.type === VERIFY_MESSAGE && isSessionId(record.sessionId);
}

export function isInstallId(value: unknown): value is string {
  return typeof value === "string" && INSTALL_ID_PATTERN.test(value);
}

/** 32 URL-safe characters from 24 random bytes. */
export function newInstallId(bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(24))): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * A pasted purchase code: the bare cs_... id, or the whole thank-you page address. Null
 * when it is neither, so a typo never reaches the server.
 */
export function parseSessionInput(text: string): string | null {
  const trimmed = text.trim();
  if (isSessionId(trimmed)) return trimmed;
  return sessionIdFromSuccessUrl(trimmed);
}

export function verifyStatusOf(body: unknown): VerifyStatus {
  const status = body && typeof body === "object" ? (body as { status?: unknown }).status : undefined;
  return status === "paid" || status === "unpaid" || status === "limit" || status === "consent" ? status : "retry";
}

export function verifyStateFromUnknown(value: unknown): VerifyState | null {
  return value === "checking" || value === "retry" || value === "limit" || value === "unpaid" || value === "consent"
    ? value
    : null;
}

/** One POST to the Worker. A network error, timeout or unreadable answer is "retry". */
export async function requestVerify(
  sessionId: string,
  installId: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<VerifyStatus> {
  const controller = typeof AbortController === "function" ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    const response = await fetchImpl(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, install_id: installId }),
      credentials: "omit",
      cache: "no-store",
      signal: controller?.signal,
    });
    const status = verifyStatusOf(await response.json());
    return status === "consent" ? "retry" : status;
  } catch {
    return "retry";
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The popup line for a purchase that is not unlocked yet, or null for none. */
export type VerifyNote = { text: string; retry: boolean; dismiss: boolean; confirm?: boolean };

export const VERIFY_CHECKING_TEXT = "Confirming your Focus mode payment…";
export const VERIFY_RETRY_TEXT = "Couldn't confirm payment yet — retry";
export const VERIFY_LIMIT_TEXT =
  "Focus mode is already active on 3 devices for this purchase. " +
  "Email hakka_kanon@live.no with your purchase code to move it.";
export const VERIFY_UNPAID_TEXT = "That purchase code wasn't found or isn't paid. Check it and try again.";
export const VERIFY_CONSENT_TEXT =
  "To unlock Focus mode, Tamis sends your purchase code to its server to check it with Stripe.";
export const VERIFY_DENIED_TEXT =
  "Focus mode can't be confirmed without sending the purchase code to Tamis's server.";
export const VERIFY_UNLOCKED_TEXT = "Focus mode unlocked.";

/** Shown in the popup right after its own Restore, Retry or Confirm unlocked Focus mode. */
export const VERIFY_UNLOCKED_NOTE: VerifyNote = { text: VERIFY_UNLOCKED_TEXT, retry: false, dismiss: true };

/** denied: the user just turned down the Firefox data-collection prompt. */
export function verifyNote(state: VerifyState | null, paid: boolean, denied = false): VerifyNote | null {
  // Existing buyers keep Focus mode; a stale check never shows over it.
  if (paid || state === null) return null;
  switch (state) {
    case "checking":
      return { text: VERIFY_CHECKING_TEXT, retry: false, dismiss: false };
    case "retry":
      return { text: VERIFY_RETRY_TEXT, retry: true, dismiss: true };
    case "limit":
      return { text: VERIFY_LIMIT_TEXT, retry: false, dismiss: true };
    case "unpaid":
      return { text: VERIFY_UNPAID_TEXT, retry: false, dismiss: true };
    case "consent":
      return { text: denied ? VERIFY_DENIED_TEXT : VERIFY_CONSENT_TEXT, retry: false, dismiss: true, confirm: true };
  }
}
