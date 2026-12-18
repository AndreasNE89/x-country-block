import { uninstallUrl } from "../shared/feedback.ts";
import { onlyShowAllowed, trialStartedAtFromUnknown } from "../shared/license.ts";
import {
  addFocusDay,
  FOCUS_TRIAL_KEY,
  localDayKey,
  RATE_CARD_KEY,
  rateCardActedFrom,
  rateCardOnInstalled,
  recordWinDay,
} from "../shared/rate-card.ts";

type LocalArea = {
  get: (keys: string[]) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
};

type Deps = { storage: LocalArea; now?: () => number };

/** Starts the rate-card record on install, or migrates it on the first update that has the card. */
export async function initRateCard(deps: Deps, reason: string): Promise<void> {
  const now = deps.now ?? Date.now;
  try {
    const stored = await deps.storage.get([RATE_CARD_KEY]);
    const next = rateCardOnInstalled(stored[RATE_CARD_KEY], reason, now());
    if (next) await deps.storage.set({ [RATE_CARD_KEY]: next });
  } catch {
    // storage unavailable: the card just never shows
  }
}

/**
 * Notes a day on which the filter hid or highlighted a post. Badge counts arrive often, so
 * after the first one each day nothing touches storage until the day changes.
 */
export function createWinRecorder(deps: Deps): (count: number) => void {
  const now = deps.now ?? Date.now;
  let lastDay: string | null = null;
  let running: Promise<void> = Promise.resolve();
  return (count) => {
    if (!(count > 0)) return;
    const day = localDayKey(now());
    if (day === lastDay) return;
    lastDay = day;
    running = running.then(async () => {
      try {
        const stored = await deps.storage.get([RATE_CARD_KEY]);
        const next = recordWinDay(stored[RATE_CARD_KEY], day, now());
        if (next) await deps.storage.set({ [RATE_CARD_KEY]: next });
      } catch {
        if (lastDay === day) lastDay = null; // try again on the next count
      }
    });
  };
}

/**
 * Notes a day on which Focus mode set posts aside during the free trial (not after buying).
 * Same once-a-day pattern as the win recorder; read by the popup's trial-ended notice.
 */
export function createFocusRecorder(deps: Deps): (count: number) => void {
  const now = deps.now ?? Date.now;
  let lastDay: string | null = null;
  let running: Promise<void> = Promise.resolve();
  return (count) => {
    if (!(count > 0)) return;
    const day = localDayKey(now());
    if (day === lastDay) return;
    running = running.then(async () => {
      if (day === lastDay) return;
      try {
        const stored = await deps.storage.get(["filterMode", "onlyShowPaid", "trialStartedAt", FOCUS_TRIAL_KEY]);
        if (stored.filterMode !== "only" || stored.onlyShowPaid === true) return;
        const started = trialStartedAtFromUnknown(stored.trialStartedAt);
        if (!onlyShowAllowed(false, started, now())) return;
        lastDay = day;
        const next = addFocusDay(stored[FOCUS_TRIAL_KEY], day);
        if (next) await deps.storage.set({ [FOCUS_TRIAL_KEY]: next });
      } catch {
        if (lastDay === day) lastDay = null;
      }
    });
  };
}

/** Rate it or Something's off? on the thank-you page: the popup card is done for good. */
export async function markRateCardDone(deps: Deps): Promise<void> {
  const now = deps.now ?? Date.now;
  try {
    const stored = await deps.storage.get([RATE_CARD_KEY]);
    const next = rateCardActedFrom(stored[RATE_CARD_KEY], now());
    if (next) await deps.storage.set({ [RATE_CARD_KEY]: next });
  } catch {
    // storage unavailable: the popup card may ask once more
  }
}

type RuntimeLike = {
  getManifest?: () => { version: string };
  setUninstallURL?: (url: string) => Promise<void> | void;
};

/** Points the uninstall survey at this version; a no-op where the browser lacks the API. */
export function setUninstallSurvey(
  runtime: RuntimeLike | undefined,
  lang: string | undefined,
  firefox = false,
): void {
  try {
    const set = runtime?.setUninstallURL;
    if (typeof set !== "function") return;
    const version = runtime?.getManifest?.().version ?? "";
    const url = firefox ? uninstallUrl(null, null) : uninstallUrl(version, lang ?? "");
    void Promise.resolve(set.call(runtime, url)).catch(() => undefined);
  } catch {
    // unsupported
  }
}
