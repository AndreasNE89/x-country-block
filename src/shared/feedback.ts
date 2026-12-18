// Every outside link the rate card and the uninstall survey use, in one place. The feedback
// Worker gets only the extension name, its version and the UI language; no identifiers.

export const FEEDBACK_BASE = "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev";
export const FEEDBACK_EXT = "tamis";
/** The AMO listing kept the old slug when the extension was renamed. */
export const AMO_LISTING = "https://addons.mozilla.org/firefox/addon/x-country-block/";

export type StoreTarget = "chrome" | "edge" | "firefox";

/** "nb-NO" → "nb"; anything unusable → "en". */
export function uiLang(tag: string | undefined | null): string {
  const lang = (tag ?? "").slice(0, 2).toLowerCase();
  return /^[a-z]{2}$/.test(lang) ? lang : "en";
}

function feedbackPageUrl(path: "bye" | "feedback", version: string | null, lang: string | null): string {
  const query = new URLSearchParams({ ext: FEEDBACK_EXT });
  if (version !== null) query.set("v", version);
  if (lang !== null) query.set("lang", uiLang(lang));
  return `${FEEDBACK_BASE}/${path}?${query.toString()}`;
}

export function uninstallUrl(version: string | null, lang: string | null): string {
  return feedbackPageUrl("bye", version, lang);
}

export function feedbackUrl(version: string | null, lang: string | null): string {
  return feedbackPageUrl("feedback", version, lang);
}

/** The store's review page for this install. */
export function storeReviewUrl(target: StoreTarget, extensionId: string): string {
  if (target === "firefox") return `${AMO_LISTING}reviews/`;
  const id = encodeURIComponent(extensionId);
  if (target === "edge") return `https://microsoftedge.microsoft.com/addons/detail/${id}`;
  return `https://chromewebstore.google.com/detail/${id}/reviews`;
}

/** The Chrome Web Store item id (store/listing.md). Edge keeps it for an install from there. */
export const CHROME_WEB_STORE_ID = "gbealimmmdpllngehcjmgaifdmodijhm";

/**
 * Which store this build came from. Firefox is fixed at build time; the Chrome package also
 * ships to Edge Add-ons, so Edge is told apart by its user agent, unless the install carries the
 * Chrome Web Store's id: Edge installs from that store too, and Edge Add-ons has no page for it.
 */
export function storeTarget(firefoxBuild: boolean, userAgent: string, extensionId?: string): StoreTarget {
  if (firefoxBuild) return "firefox";
  if (extensionId === CHROME_WEB_STORE_ID) return "chrome";
  return /\bEdg\//.test(userAgent) ? "edge" : "chrome";
}
