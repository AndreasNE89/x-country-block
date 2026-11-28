// Runs on the Stripe success page: the privacy page (source docs/privacy.html,
// published from the AndreasNE89.github.io site repo). It may be an older copy
// without the styled #paid-note or #paid-session, so those are created when missing.
// The Checkout Session id goes only to the background script, which checks it with the
// tamis-verify Worker. This page never sends it anywhere.
import { sessionIdFromSuccessUrl } from "./shared/stripe.ts";
import { VERIFY_MESSAGE, verifyStatusOf, type VerifyStatus } from "./shared/verify.ts";

export const PAID_CHECKING_TEXT = "Tamis is confirming your payment…";
export const PAID_UNLOCKED_TEXT = "Tamis Focus mode is unlocked. You can close this tab.";
export const PAID_LIMIT_TEXT =
  "This purchase already unlocks Focus mode on 3 devices, so Tamis can't add this one. " +
  "Email norway4metal@gmail.com with the purchase code below if you need it moved.";
export const PAID_UNPAID_TEXT =
  "Stripe hasn't confirmed this payment. If you were charged, email norway4metal@gmail.com " +
  "with the purchase code below.";
export const PAID_FAILED_TEXT =
  "Tamis couldn't confirm the payment yet. Open the Tamis popup and choose Retry.";
export const PAID_CONSENT_TEXT =
  "Almost done: open the Tamis popup and choose “Confirm your purchase” to unlock Focus mode.";
export const SESSION_HELP_TEXT =
  "Your purchase code. Copy it to restore Pro on another device: in the Tamis popup, choose " +
  "“Already bought? Restore Focus mode” and paste it.";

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

export async function confirmPaidPage(
  doc: Document,
  sessionId: string,
  send: (message: unknown) => Promise<unknown> | void,
): Promise<VerifyStatus> {
  showSessionId(doc, sessionId);
  showNote(doc, PAID_CHECKING_TEXT);
  let reply: unknown;
  try {
    reply = await send({ type: VERIFY_MESSAGE, sessionId });
  } catch {
    reply = undefined;
  }
  const status = verifyStatusOf(reply);
  showNote(doc, RESULT_TEXT[status]);
  return status;
}

const pageSessionId = typeof location === "undefined" ? null : sessionIdFromSuccessUrl(location.href);
if (pageSessionId) {
  void confirmPaidPage(document, pageSessionId, (message) => chrome.runtime.sendMessage(message));
}
