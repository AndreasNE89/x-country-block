// Tamis Focus mode verification: checks a Stripe Checkout Session and gives the asking
// install one of the purchase's device slots, recorded in the session's own metadata.
// A simplified port of the slot protocol proven in Clipwell (Vidflex src/lib/plus-redeem.ts).
//
// Stripe behavior this relies on (measured in the Stripe sandbox, 2026-09-22):
// - One idempotency key, concurrent requests with different params: exactly one write
//   lands; the rest get 409 (idempotency_key_in_use).
// - The same key later with different params: 400 idempotency_error, nothing written.
// - The same key with identical params: the stored response is replayed with
//   `Idempotent-Replayed: true` and nothing is written.
// - Metadata on a complete, paid Checkout Session can be updated.
//
// Every claim bumps a revision counter and its idempotency key is built from the revision
// it read, so two installs racing for the last slot share one key and Stripe lets one write
// through. The loser re-reads and sees the slot taken.

const STRIPE_API = "https://api.stripe.com/v1";

export const SESSION_ID_PATTERN = /^cs_(live|test)_[A-Za-z0-9]+$/;
export const INSTALL_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

/** One Focus mode purchase unlocks this many installs. */
export const MAX_DEVICES = 3;
/** Comma-separated install ids holding a slot. */
export const DEVICES_KEY = "tamis_devices";
/** Claim counter; claim idempotency keys are built from it, so a key is never reused. */
export const REV_KEY = "tamis_rev";
/** Support sets this to "1" (in the Stripe dashboard) to stop a refunded purchase unlocking new installs. */
export const REVOKED_KEY = "tamis_revoked";

/** Each lost race uses up a slot, so a few extra passes cover in-flight waits too. */
const MAX_ATTEMPTS = MAX_DEVICES + 3;
const IN_FLIGHT_WAIT_MS = 300;

export type VerifyStatus = "paid" | "unpaid" | "limit" | "retry";

export type CheckoutSession = {
  id: string;
  mode?: string | null;
  status?: string | null;
  payment_status?: string | null;
  payment_link?: string | { id?: string | null } | null;
  payment_intent?:
    | string
    | {
        latest_charge?:
          | string
          | { refunded?: boolean | null; amount_refunded?: number | null }
          | null;
      }
    | null;
  metadata?: Record<string, string | null | undefined> | null;
};

export type ClaimResult =
  /** A fresh write; the returned session reflects it. */
  | { kind: "stored"; session: CheckoutSession }
  /** A 2xx whose body can't be trusted (a replay, or unreadable). Re-read before granting. */
  | { kind: "unconfirmed" }
  /** Another request under the same key is still running. */
  | { kind: "in_flight" }
  /** The key already finished: with other params, or with a failure Stripe now replays. */
  | { kind: "key_used" }
  | { kind: "failed" };

export type StripeApi = {
  /** Undefined when the session does not exist. Throws when Stripe can't answer right now. */
  getSession: (sessionId: string) => Promise<CheckoutSession | undefined>;
  claim: (sessionId: string, metadata: Record<string, string>, idempotencyKey: string) => Promise<ClaimResult>;
};

function paymentLinkId(session: CheckoutSession): string {
  const link = session.payment_link;
  if (typeof link === "string") return link;
  return typeof link?.id === "string" ? link.id : "";
}

export function isRefundedSession(session: CheckoutSession): boolean {
  const pi = session.payment_intent;
  if (!pi || typeof pi === "string") return false;
  const charge = pi.latest_charge;
  if (!charge || typeof charge === "string") return false;
  return charge.refunded === true || (typeof charge.amount_refunded === "number" && charge.amount_refunded > 0);
}

/** Whether the session is a finished, paid, unrefunded Focus mode purchase from our Payment Link. */
export function isPaidSession(session: CheckoutSession, paymentLink: string): boolean {
  if (!paymentLink) return false;
  if (session.mode !== undefined && session.mode !== null && session.mode !== "payment") return false;
  if (session.metadata?.[REVOKED_KEY] === "1") return false;
  if (isRefundedSession(session)) return false;
  return (
    session.status === "complete" && session.payment_status === "paid" && paymentLinkId(session) === paymentLink
  );
}

/** Install ids holding a slot, deduplicated. */
export function sessionDevices(session: CheckoutSession): string[] {
  const listed = (session.metadata?.[DEVICES_KEY] ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return [...new Set(listed)];
}

/**
 * The claim counter, 0 when absent. Null when present but not a whole number: guessing 0
 * would reuse the first claim's key, so the claim refuses instead.
 */
export function sessionRev(session: CheckoutSession): number | null {
  const raw = session.metadata?.[REV_KEY]?.trim() ?? "";
  if (!raw) return 0;
  if (!/^\d{1,15}$/.test(raw)) return null;
  const rev = Number(raw);
  return Number.isSafeInteger(rev) ? rev : null;
}

export function claimKey(sessionId: string, rev: number): string {
  return `tamis-pro-v1-${sessionId}-r${rev}`;
}

/** Metadata recording `devices` at revision `nextRev`. Deterministic, so racing installs send identical keys. */
export function claimMetadata(devices: string[], nextRev: number): Record<string, string> {
  return { [DEVICES_KEY]: devices.join(","), [REV_KEY]: String(nextRev) };
}

function defaultWait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/**
 * Give `installId` one of the purchase's slots. A grant needs either a fresh write that lists
 * the device or a read that lists it, never a replayed body.
 */
export async function redeemDevice(input: {
  sessionId: string;
  installId: string;
  paymentLink: string;
  api: StripeApi;
  wait?: (ms: number) => Promise<void>;
}): Promise<VerifyStatus> {
  const wait = input.wait ?? defaultWait;
  const spent = new Set<string>();
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    let session: CheckoutSession | undefined;
    try {
      session = await input.api.getSession(input.sessionId);
    } catch {
      return "retry";
    }
    if (!session || !isPaidSession(session, input.paymentLink)) return "unpaid";
    const devices = sessionDevices(session);
    if (devices.includes(input.installId)) return "paid";
    if (devices.length >= MAX_DEVICES) return "limit";
    const rev = sessionRev(session);
    if (rev === null) return "retry";
    const key = claimKey(session.id, rev);
    // This key already finished without moving the revision. Nothing can land under it.
    if (spent.has(key)) return "retry";
    const claimed = await input.api.claim(session.id, claimMetadata([...devices, input.installId], rev + 1), key);
    switch (claimed.kind) {
      case "stored":
        if (sessionDevices(claimed.session).includes(input.installId)) return "paid";
        break;
      case "unconfirmed":
      case "key_used":
        spent.add(key);
        break;
      case "in_flight":
        await wait(IN_FLIGHT_WAIT_MS);
        break;
      case "failed":
        return "retry";
      default: {
        const exhaustive: never = claimed;
        return exhaustive;
      }
    }
    // Read again: another install may have taken this slot, or our own write may have landed.
  }
  return "retry";
}

class StripeUnavailable extends Error {}

export function stripeRestApi(secret: string, fetchImpl: typeof fetch = fetch): StripeApi {
  const auth = { authorization: `Bearer ${secret}` };
  const sessionUrl = (id: string) => `${STRIPE_API}/checkout/sessions/${encodeURIComponent(id)}`;
  return {
    async getSession(sessionId) {
      let response: Response;
      try {
        response = await fetchImpl(`${sessionUrl(sessionId)}?expand[]=payment_intent.latest_charge`, { headers: auth });
      } catch {
        throw new StripeUnavailable("Stripe lookup failed.");
      }
      if (response.status === 403) {
        // Fallback when the restricted key lacks Charges/PaymentIntents read scope. If the plain
        // lookup works, buyers still get in but refunds cannot be seen, so say so in the Worker log.
        try {
          response = await fetchImpl(sessionUrl(sessionId), { headers: auth });
        } catch {
          throw new StripeUnavailable("Stripe lookup failed.");
        }
        if (response.ok) {
          console.warn("Stripe key cannot read PaymentIntents/Charges: refund check skipped. See worker/README.md, Deploy step 1.");
        } else if (response.status === 403) {
          console.warn("Stripe refused the key (403), so nobody can unlock: check its permissions. See worker/README.md, Deploy step 1.");
        }
      }
      if (response.ok) return (await response.json()) as CheckoutSession;
      if (response.status === 404) return undefined;
      throw new StripeUnavailable(`Stripe lookup failed (${response.status}).`);
    },
    async claim(sessionId, metadata, idempotencyKey) {
      const body = new URLSearchParams();
      for (const [key, value] of Object.entries(metadata)) body.set(`metadata[${key}]`, value);
      let response: Response;
      try {
        response = await fetchImpl(sessionUrl(sessionId), {
          method: "POST",
          headers: {
            ...auth,
            "content-type": "application/x-www-form-urlencoded",
            "idempotency-key": idempotencyKey,
          },
          body,
        });
      } catch {
        return { kind: "failed" };
      }
      const replayed = response.headers.get("idempotent-replayed") === "true";
      if (response.ok) {
        if (replayed) return { kind: "unconfirmed" };
        try {
          return { kind: "stored", session: (await response.json()) as CheckoutSession };
        } catch {
          return { kind: "unconfirmed" };
        }
      }
      // A 409 is idempotency_key_in_use: another request under this key is still running.
      if (response.status === 409) return { kind: "in_flight" };
      // A replayed error is a failure Stripe stored under this key; the key can never succeed now.
      if (replayed) return { kind: "key_used" };
      const error = (await response.json().catch(() => undefined)) as { error?: { type?: string } } | undefined;
      if (error?.error?.type === "idempotency_error") return { kind: "key_used" };
      return { kind: "failed" };
    },
  };
}

export function bumpRevMetadata(session: CheckoutSession): Record<string, string> | null {
  const rev = sessionRev(session);
  if (rev === null) return null;
  return { [DEVICES_KEY]: sessionDevices(session).join(","), [REV_KEY]: String(rev + 1) };
}

export type VerifyRequest = { sessionId: string; installId: string };

/** Reads `{session_id, install_id}`; null when either is missing or malformed. */
export function parseVerifyRequest(body: unknown): VerifyRequest | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const sessionId = record.session_id;
  const installId = record.install_id;
  if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) return null;
  if (typeof installId !== "string" || !INSTALL_ID_PATTERN.test(installId)) return null;
  return { sessionId, installId };
}

export type VerifyConfig = { secret?: string; paymentLink?: string; fetchImpl?: typeof fetch };

export type VerifyReply = { httpStatus: number; status: VerifyStatus };

/** Validates a verify body and redeems a slot. Transport-agnostic. */
export async function handleVerify(body: unknown, config: VerifyConfig): Promise<VerifyReply> {
  const secret = config.secret?.trim() ?? "";
  const paymentLink = config.paymentLink?.trim() ?? "";
  // Without the Payment Link, any paid session in the account would unlock Focus mode.
  if (!secret || !/^plink_[A-Za-z0-9]+$/.test(paymentLink) || paymentLink === "plink_REPLACE") {
    return { httpStatus: 503, status: "retry" };
  }
  const request = parseVerifyRequest(body);
  if (!request) return { httpStatus: 400, status: "unpaid" };
  const status = await redeemDevice({ ...request, paymentLink, api: stripeRestApi(secret, config.fetchImpl) });
  return { httpStatus: status === "retry" ? 503 : 200, status };
}
