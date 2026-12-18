import {
  BADGE_BACKGROUND_COLOR,
  BADGE_TEXT_COLOR,
  formatBadgeText,
  isBadgeMessage,
} from "../shared/badge.ts";
import { LEGACY_EXTPAY_KEYS, shouldClearLegacyPayData } from "../shared/license.ts";
import { hasPurchaseConsent, PURCHASE_DATA_COLLECTION } from "../shared/data-consent.ts";
import { isVerifyMessage, SESSION_KEY, VERIFY_STATE_KEY } from "../shared/verify.ts";
import { createPurchaseVerifier } from "./verify-purchase.ts";
import { isRateDoneMessage } from "../shared/rate-card.ts";
import { createFocusRecorder, createWinRecorder, initRateCard, markRateCardDone, setUninstallSurvey } from "./rate-card.ts";

type SyncArea = { remove: (keys: string[]) => Promise<void> };

/** Run an extension API call that may be missing, return void, or reject (e.g. a closed tab). */
function quietly(call: () => Promise<unknown> | unknown): void {
  try {
    void Promise.resolve(call()).catch(() => undefined);
  } catch {
    // API missing or threw synchronously
  }
}

function paintBadgeColors(tabId?: number): void {
  const scope = tabId === undefined ? {} : { tabId };
  quietly(() => chrome.action.setBadgeBackgroundColor({ color: BADGE_BACKGROUND_COLOR, ...scope }));
  const setTextColor = chrome.action.setBadgeTextColor;
  if (typeof setTextColor === "function") {
    quietly(() => setTextColor.call(chrome.action, { color: BADGE_TEXT_COLOR, ...scope }));
  }
}

// Focus mode unlocks only when the tamis-verify Worker confirms the Checkout Session.
// On Firefox nothing is sent until the user grants the data-collection permission in the popup.
const verifyPurchase = createPurchaseVerifier({
  storage: chrome.storage.local,
  allowed: () => hasPurchaseConsent(chrome.permissions, __XCB_FIREFOX__),
});

// 0.1.x also stored a derived onlyShowUnlocked flag; parseSettings ignores it, so drop it.
const LEGACY_LOCAL_KEYS = ["onlyShowUnlocked"];

async function clearLegacyPayData(): Promise<void> {
  const keys = [...LEGACY_EXTPAY_KEYS];
  try {
    await chrome.storage.local.remove([...keys, ...LEGACY_LOCAL_KEYS]);
  } catch {
    // nothing to remove
  }
  try {
    const sync = (chrome.storage as typeof chrome.storage & { sync?: SyncArea }).sync;
    await sync?.remove(keys);
  } catch {
    // storage.sync is off or unavailable
  }
}

paintBadgeColors();

// Counts days the filter did something, for the once-only rate card (stays on this device).
const recordWin = createWinRecorder({ storage: chrome.storage.local });
// Days Focus mode was used during the free trial, for the trial-ended notice (on this device).
const recordFocus = createFocusRecorder({ storage: chrome.storage.local });

function uiLanguage(): string | undefined {
  try {
    return chrome.i18n?.getUILanguage?.() ?? globalThis.navigator?.language;
  } catch {
    return undefined;
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  if (shouldClearLegacyPayData(details)) void clearLegacyPayData();
  void initRateCard({ storage: chrome.storage.local }, details.reason);
  setUninstallSurvey(chrome.runtime, uiLanguage(), __XCB_FIREFOX__);
});

try {
  chrome.runtime.onStartup?.addListener(() => setUninstallSurvey(chrome.runtime, uiLanguage(), __XCB_FIREFOX__));
} catch {
  // no onStartup in this browser
}

try {
  chrome.permissions?.onAdded?.addListener((added) => {
    if (!__XCB_FIREFOX__) return;
    if (!added.data_collection?.some((entry) => (PURCHASE_DATA_COLLECTION as readonly string[]).includes(entry))) {
      return;
    }
    void (async () => {
      try {
        const stored = await chrome.storage.local.get([SESSION_KEY, VERIFY_STATE_KEY, "onlyShowPaid"]);
        if (stored.onlyShowPaid === true || stored[VERIFY_STATE_KEY] !== "consent") return;
        const sessionId = stored[SESSION_KEY];
        if (typeof sessionId === "string" && sessionId) await verifyPurchase(sessionId);
      } catch {
        // storage unavailable
      }
    })();
  });
} catch {
  // permissions.onAdded unavailable
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // From the thank-you page or the popup's Restore. The id proves nothing by itself: the
  // Worker checks it with Stripe, so it does not matter which of our pages sent it.
  if (isVerifyMessage(message)) {
    verifyPurchase(message.sessionId).then(
      (status) => sendResponse({ status }),
      () => sendResponse({ status: "retry" }),
    );
    return true;
  }
  // The thank-you page's Rate it or Something's off?: the popup card does not ask again.
  if (isRateDoneMessage(message)) {
    void markRateCardDone({ storage: chrome.storage.local });
    return;
  }
  if (!isBadgeMessage(message)) return;
  recordWin(message.count);
  recordFocus(message.count);
  const text = formatBadgeText(message.count);
  const tabId = sender.tab?.id;
  quietly(() => chrome.action.setBadgeText(tabId === undefined ? { text } : { text, tabId }));
  if (tabId !== undefined) paintBadgeColors(tabId);
});
