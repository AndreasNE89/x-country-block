// Runs on the Stripe success page: the privacy page (source docs/privacy.html,
// published from the AndreasNE89.github.io site repo). It may be an older copy
// without the styled #paid-note or #paid-session, so those are created when missing.
// The Checkout Session id goes only to the background script, which checks it with the
// tamis-verify Worker. This page never sends it anywhere.
// After "paid" it adds one rating line with both Rate it and Something's off? (never one
// without the other). Either link marks the popup's rate card done; a buyer who already
// rated, sent feedback or said Not now twice does not see the line.
import { feedbackUrl, storeReviewUrl, storeTarget, uiLang } from "./shared/feedback.ts";
import { isRateCardFinished, RATE_CARD_KEY, RATE_DONE_MESSAGE } from "./shared/rate-card.ts";
import { sessionIdFromSuccessUrl } from "./shared/stripe.ts";
import { VERIFY_MESSAGE, verifyStatusOf, type VerifyStatus } from "./shared/verify.ts";

export const PAID_CHECKING_TEXT = "Tamis is confirming your payment…";
export const PAID_UNLOCKED_TEXT = "Tamis Focus mode is unlocked. You can close this tab.";
export const PAID_LIMIT_TEXT =
  "This purchase already unlocks Focus mode on 3 devices, so Tamis can't add this one. " +
  "Email hakka_kanon@live.no with the purchase code below if you need it moved.";
export const PAID_UNPAID_TEXT =
  "Stripe hasn't confirmed this payment. If you were charged, email hakka_kanon@live.no " +
  "with the purchase code below.";
export const PAID_FAILED_TEXT =
  "Tamis couldn't confirm the payment yet. Open the Tamis popup and choose Retry.";
export const PAID_CONSENT_TEXT =
  "Almost done: open the Tamis popup and choose “Confirm your purchase” to unlock Focus mode.";
export const SESSION_HELP_TEXT =
  "Your purchase code. Copy it to restore Pro on another device: in the Tamis popup, choose " +
  "“Already bought? Restore Focus mode” and paste it.";

export const RATE_LEAD_TEXT = "Enjoying Tamis? A quick rating helps other people find it.";
export const RATE_REVIEW_TEXT = "Rate it";
export const RATE_FEEDBACK_TEXT = "Something's off?";

export type RatingLinks = {
  /** This store's review page for this install. */
  reviewUrl: string;
  feedbackUrl: string;
  /** The stored rate-card record, so a finished card keeps the line away too. */
  readRateCard?: () => Promise<unknown>;
};

const RESULT_TEXT: Record<VerifyStatus, string> = {
  paid: PAID_UNLOCKED_TEXT,
  limit: PAID_LIMIT_TEXT,
  unpaid: PAID_UNPAID_TEXT,
  retry: PAID_FAILED_TEXT,
  consent: PAID_CONSENT_TEXT,
};

// Only for a page that has no #paid-note of its own (and so no styles for it). The same
// tint, ink and accent as docs/privacy.html, in its light or dark variant.
const NOTE_BASE = "margin:16px 0;padding:12px 16px;border-radius:8px;font-weight:600;";
const NOTE_LIGHT = "background:#E6F2F2;color:#14201F;border-left:3px solid #FFB638";
const NOTE_DARK = "background:#1B3033;color:#E8EFEF;border-left:3px solid #FFC45C";
const SESSION_BASE = "margin:0 0 24px;";
const CODE_STYLE = "user-select:all;word-break:break-all;font-family:ui-monospace,Consolas,monospace;";
const RATE_STYLE = "margin:0 0 16px;";

function prefersDark(doc: Document): boolean {
  try {
    return doc.defaultView?.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
  } catch {
    return false;
  }
}

function noteElement(doc: Document): HTMLElement {
  let note = doc.getElementById("paid-note");
  if (!note) {
    note = doc.createElement("p");
    note.id = "paid-note";
    note.setAttribute("style", NOTE_BASE + (prefersDark(doc) ? NOTE_DARK : NOTE_LIGHT));
    (doc.body ?? doc.documentElement).prepend(note);
  }
  return note;
}

function showNote(doc: Document, text: string): void {
  const note = noteElement(doc);
  // The page's own note keeps the page's styles, including its dark theme.
  note.textContent = text;
  note.hidden = false;
  note.setAttribute("role", "status");
}

/** Shows the purchase code under the note, so the buyer can restore on another device. */
export function showSessionId(doc: Document, sessionId: string): void {
  let box = doc.getElementById("paid-session");
  if (!box) {
    box = doc.createElement("div");
    box.id = "paid-session";
    box.setAttribute("style", SESSION_BASE);
    const help = doc.createElement("p");
    help.className = "paid-session-help";
    help.textContent = SESSION_HELP_TEXT;
    const code = doc.createElement("code");
    code.id = "paid-session-id";
    code.setAttribute("style", CODE_STYLE);
    box.append(help, code);
    noteElement(doc).after(box);
  }
  let code = doc.getElementById("paid-session-id");
  if (!code) {
    code = doc.createElement("code");
    code.id = "paid-session-id";
    box.append(code);
  }
  code.textContent = sessionId;
  box.hidden = false;
}

type Send = (message: unknown) => Promise<unknown> | void;

function hideRatingLine(doc: Document): void {
  const line = doc.getElementById("paid-rate");
  if (line) line.hidden = true;
}

function ratingLink(doc: Document, id: string, text: string, href: string, send: Send): HTMLAnchorElement {
  const link = doc.createElement("a");
  link.id = id;
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = text;
  const done = () => {
    try {
      void Promise.resolve(send({ type: RATE_DONE_MESSAGE })).catch(() => undefined);
    } catch {
      // the extension was reloaded: the popup card may ask once more
    }
  };
  link.addEventListener("click", done);
  // A middle click opens the link too, without a click event.
  link.addEventListener("auxclick", (event) => {
    if (event.button === 1) done();
  });
  return link;
}

/** The rating line under the unlock note: Rate it and Something's off?, always together. */
export async function showRatingLine(doc: Document, links: RatingLinks, send: Send): Promise<void> {
  if (links.readRateCard) {
    try {
      if (isRateCardFinished(await links.readRateCard())) return;
    } catch {
      // unreadable: show the line, the background script ignores a finished card
    }
  }
  let line = doc.getElementById("paid-rate");
  if (!line) {
    line = doc.createElement("p");
    line.id = "paid-rate";
    line.setAttribute("style", RATE_STYLE);
    line.append(
      doc.createTextNode(`${RATE_LEAD_TEXT} `),
      ratingLink(doc, "paid-rate-review", RATE_REVIEW_TEXT, links.reviewUrl, send),
      doc.createTextNode(" · "),
      ratingLink(doc, "paid-rate-feedback", RATE_FEEDBACK_TEXT, links.feedbackUrl, send),
    );
    noteElement(doc).after(line);
  }
  line.hidden = false;
}

export async function confirmPaidPage(
  doc: Document,
  sessionId: string,
  send: Send,
  rating?: RatingLinks,
): Promise<VerifyStatus> {
  showSessionId(doc, sessionId);
  hideRatingLine(doc);
  showNote(doc, PAID_CHECKING_TEXT);
  let reply: unknown;
  try {
    reply = await send({ type: VERIFY_MESSAGE, sessionId });
  } catch {
    reply = undefined;
  }
  const status = verifyStatusOf(reply);
  showNote(doc, RESULT_TEXT[status]);
  // Only a confirmed unlock asks for a rating; never next to a payment problem.
  if (status === "paid" && rating) await showRatingLine(doc, rating, send);
  return status;
}

/** This build's store review page and feedback page, as the popup's rate card uses them. */
export function pageRatingLinks(api: typeof chrome, firefox: boolean, nav: Navigator): RatingLinks {
  let version = "";
  try {
    version = api.runtime.getManifest().version;
  } catch {
    version = "";
  }
  let lang: string | undefined;
  try {
    lang = api.i18n?.getUILanguage?.() ?? nav.language;
  } catch {
    lang = undefined;
  }
  return {
    reviewUrl: storeReviewUrl(storeTarget(firefox, nav.userAgent, api.runtime.id), api.runtime.id ?? ""),
    feedbackUrl: feedbackUrl(version, uiLang(lang)),
    readRateCard: async () => (await api.storage.local.get([RATE_CARD_KEY]))[RATE_CARD_KEY],
  };
}

const pageSessionId = typeof location === "undefined" ? null : sessionIdFromSuccessUrl(location.href);
if (pageSessionId) {
  void confirmPaidPage(
    document,
    pageSessionId,
    (message) => chrome.runtime.sendMessage(message),
    pageRatingLinks(chrome, __XCB_FIREFOX__, navigator),
  );
}
