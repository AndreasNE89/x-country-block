import { t } from "../shared/i18n.ts";
import { ONLY_SHOW_TRIAL_DAYS, PRO_PRICE_LABEL, trialDaysLeft } from "../shared/license.ts";
import type { Settings } from "../shared/types.ts";

export type ProState = "paid" | "trial" | "ended" | "locked";

export type ProCard = {
  /** The free trial was used up (or its start date is not believable). */
  ended: boolean;
  showTrial: boolean;
  /** Only show is still selected but locked, so offer the way back to Hide. */
  showSwitchToHide: boolean;
  /** The line at the top of the card, if any. */
  notice: string | null;
};

export type ProView = {
  state: ProState;
  card: ProCard | null;
  trialChip: string | null;
  /**
   * Only show is still selected but locked, and the card is not open: a one-line
   * reminder with a way into the card, so the pick list keeps its room.
   */
  stuckChip: string | null;
};

export const FOCUS_BODY = t("focusBody");
export const TRIAL_ENDED_TEXT = t("trialEnded");

/** The trial-ended notice, with how many days Focus mode actually ran during the trial. */
export function trialEndedText(focusDays = 0): string {
  if (focusDays >= 2) return t("trialEndedRecap", focusDays);
  if (focusDays === 1) return t("trialEndedRecapOne");
  return TRIAL_ENDED_TEXT;
}
// The status line already says the trial ended and nothing is filtered; this says what's next.
export const STUCK_TEXT = t("stuckText");

export function proState(settings: Settings): ProState {
  if (settings.onlyShowPaid) return "paid";
  if (settings.onlyShowUnlocked) return "trial";
  if (settings.trialExpired) return "ended";
  return "locked";
}

export function proView(settings: Settings, cardOpen: boolean, now = Date.now(), focusDays = 0): ProView {
  const state = proState(settings);
  const locked = state === "ended" || state === "locked";
  const stuckInOnly = locked && settings.filterMode === "only";
  const ended = state === "ended";
  return {
    state,
    card:
      locked && cardOpen
        ? {
            ended,
            showTrial: state === "locked",
            showSwitchToHide: stuckInOnly,
            notice:
              ended && focusDays > 0
                ? stuckInOnly
                  ? `${trialEndedText(focusDays)} ${STUCK_TEXT}`
                  : trialEndedText(focusDays)
                : stuckInOnly
                  ? STUCK_TEXT
                  : ended
                    ? TRIAL_ENDED_TEXT
                    : null,
          }
        : null,
    trialChip: state === "trial" ? trialChipText(trialDaysLeft(settings.trialStartedAt, now)) : null,
    stuckChip: stuckInOnly && !cardOpen ? (ended ? t("chipTrialEnded") : t("chipFocusLocked")) : null,
  };
}

export function trialChipText(days: number): string {
  return days === 1 ? t("trialOneDayLeft") : t("trialDaysLeft", days);
}

export function unlockLabel(): string {
  return t("unlockPrice", PRO_PRICE_LABEL);
}

export function priceLine(): string {
  // The same device limit the tamis-verify Worker enforces (MAX_DEVICES) and Restore's help names.
  return t("priceLine", PRO_PRICE_LABEL);
}

export function trialButtonLabel(): string {
  return t("tryFreeDays", ONLY_SHOW_TRIAL_DAYS);
}
