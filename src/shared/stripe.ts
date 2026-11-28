export const STRIPE_PAYMENT_LINK = "https://buy.stripe.com/5kQ28q1YCgfp2xjeR63VC00";
export const STRIPE_SUCCESS_PATH = "https://andreasne89.github.io/x-country-block/privacy.html";
/** The paid-page content script's match pattern, as both manifests list it. */
export const PAID_PAGE_MATCH = `${STRIPE_SUCCESS_PATH}*`;

/** Real Checkout Session ids look like cs_live_... or cs_test_... (the worker checks the same). */
export const SESSION_ID_PATTERN = /^cs_(live|test)_[A-Za-z0-9]+$/;

export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && SESSION_ID_PATTERN.test(value);
}

/**
 * The Checkout Session id on the Stripe success page, or null for any other URL.
 * Only an id the verify server confirms unlocks anything; this just finds it.
 */
export function sessionIdFromSuccessUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (`${parsed.origin}${parsed.pathname}` !== STRIPE_SUCCESS_PATH) return null;
    const id = parsed.searchParams.get("session_id") ?? "";
    return isSessionId(id) ? id : null;
  } catch {
    return null;
  }
}

export function isStripeSuccessUrl(url: string): boolean {
  return sessionIdFromSuccessUrl(url) !== null;
}
