// The once-only "rate Tamis" card: its stored record, when it may show, and what each button
// does to it. Pure (no extension APIs), so the rules are unit-tested on their own. The record
// stays in storage.local and never leaves the device.

export const RATE_CARD_KEY = "rateCard.v1";

export const DAY_MS = 24 * 60 * 60 * 1000;
/** The card never shows in the first week after install. */
export const MIN_AGE_MS = 7 * DAY_MS;
/** Distinct local days on which the filter hid or highlighted at least one post. */
export const WIN_THRESHOLD = 5;
/** Not now: ask again after this long (once; a second Not now ends it). */
export const LATER_MS = 30 * DAY_MS;
/** Only recent days are kept for the dedupe; `wins` keeps the full count. */
export const MAX_WIN_DAYS = 10;

export type RateCardStatus = "pending" | "later" | "done" | "never";

export type RateCardRecord = {
  installedAt: number;
  wins: number;
  winDays?: string[];
  state: RateCardStatus;
  laterUntil?: number;
  dismissals: number;
};

const STATUSES: readonly RateCardStatus[] = ["pending", "later", "done", "never"];

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The stored record, or null when there is none or it is unreadable. */
export function parseRateCard(value: unknown): RateCardRecord | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<Record<keyof RateCardRecord, unknown>>;
  if (!isCount(row.installedAt) || !STATUSES.includes(row.state as RateCardStatus)) return null;
  const record: RateCardRecord = {
    installedAt: row.installedAt,
    wins: isCount(row.wins) ? Math.floor(row.wins) : 0,
    state: row.state as RateCardStatus,
    dismissals: isCount(row.dismissals) ? Math.floor(row.dismissals) : 0,
  };
  if (Array.isArray(row.winDays)) {
    record.winDays = row.winDays.filter((day): day is string => typeof day === "string").slice(-MAX_WIN_DAYS);
  }
  if (isCount(row.laterUntil)) record.laterUntil = row.laterUntil;
  return record;
}

function fresh(installedAt: number): RateCardRecord {
  return { installedAt, wins: 0, winDays: [], state: "pending", dismissals: 0 };
}

/**
 * The record to store after onInstalled, or null to leave storage alone. An existing record
 * is never reset. An update with no record (someone who used Tamis before the card existed)
 * counts as installed a week ago: eligible by time, but still needs fresh wins.
 */
export function rateCardOnInstalled(existing: unknown, reason: string, now: number): RateCardRecord | null {
  if (parseRateCard(existing)) return null;
  if (reason === "install") return fresh(now);
  if (reason === "update") return fresh(now - MIN_AGE_MS);
  return null;
}

/** The local calendar day, e.g. "2026-11-28". */
export function localDayKey(now: number): string {
  const date = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Counts `day` as a win day, once. Returns null when it was already counted (nothing to write).
 * With no record yet, starts one as the update migration does.
 */
export function recordWinDay(existing: unknown, day: string, now: number): RateCardRecord | null {
  const record = parseRateCard(existing) ?? fresh(now - MIN_AGE_MS);
  const days = record.winDays ?? [];
  if (days.includes(day)) return null;
  return { ...record, wins: record.wins + 1, winDays: [...days, day].slice(-MAX_WIN_DAYS) };
}

export function isRateCardEligible(record: RateCardRecord | null, now: number): boolean {
  if (!record) return false;
  if (now - record.installedAt < MIN_AGE_MS) return false;
  if (record.wins < WIN_THRESHOLD) return false;
  if (record.state === "pending") return true;
  return record.state === "later" && now >= (record.laterUntil ?? 0);
}

/** Rate it, or Something's off?: the card is done for good. */
export function rateCardActed(record: RateCardRecord): RateCardRecord {
  return { ...record, state: "done" };
}

/**
 * The thank-you page asks the background script to mark the card done after its own
 * Rate it or Something's off? link, so the popup does not ask again.
 */
export const RATE_DONE_MESSAGE = "xcb-rate-done" as const;

export type RateDoneMessage = { type: typeof RATE_DONE_MESSAGE };

export function isRateDoneMessage(value: unknown): value is RateDoneMessage {
  return Boolean(value && typeof value === "object" && (value as { type?: unknown }).type === RATE_DONE_MESSAGE);
}

/** True when the card will never ask again: rated, sent feedback, or Not now twice. */
export function isRateCardFinished(value: unknown): boolean {
  const state = parseRateCard(value)?.state;
  return state === "done" || state === "never";
}

/**
 * The record to store after a Rate it or Something's off? outside the popup, or null when
 * the card is already finished. With no record yet, starts one as the update migration does.
 */
export function rateCardActedFrom(existing: unknown, now: number): RateCardRecord | null {
  if (isRateCardFinished(existing)) return null;
  return rateCardActed(parseRateCard(existing) ?? fresh(now - MIN_AGE_MS));
}

/** Not now (×): back in 30 days the first time, never again the second. */
export function rateCardDismissed(record: RateCardRecord, now: number): RateCardRecord {
  const dismissals = record.dismissals + 1;
  if (dismissals >= 2) {
    const { laterUntil: _drop, ...rest } = record;
    return { ...rest, dismissals, state: "never" };
  }
  return { ...record, dismissals, state: "later", laterUntil: now + LATER_MS };
}

// ---- Focus mode trial recap ----
// Days on which Focus mode (Only show) set something aside during the free trial, so the
// "trial ended" notice can say what the trial was actually used for. Local only.
export const FOCUS_TRIAL_KEY = "focusTrialDays.v1";
const MAX_FOCUS_DAYS = 31;

export function parseFocusDays(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((d): d is string => typeof d === "string").slice(-MAX_FOCUS_DAYS) : [];
}

/** The new list with `day` added, or null when it is already there. */
export function addFocusDay(value: unknown, day: string): string[] | null {
  const days = parseFocusDays(value);
  if (days.includes(day)) return null;
  return [...days, day].slice(-MAX_FOCUS_DAYS);
}
