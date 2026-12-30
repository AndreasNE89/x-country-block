export const PRO_PRICE_LABEL = "$5.99";
export const ONLY_SHOW_TRIAL_MS = 7 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

export const ONLY_SHOW_TRIAL_DAYS = Math.round(ONLY_SHOW_TRIAL_MS / DAY_MS);

/**
 * How far in the future a stored trial start may lie and still count.
 * Covers small clock corrections; anything later is treated as tampered or broken.
 */
export const TRIAL_CLOCK_SKEW_MS = 10 * 60 * 1000;

/** Storage keys written by ExtensionPay in 0.1.0 and 0.1.1 (storage.sync, falling back to local). */
export const LEGACY_EXTPAY_KEYS = [
  "extensionpay_api_key",
  "extensionpay_installed_at",
  "extensionpay_user",
] as const;

export function trialStartedAtFromUnknown(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

export function onlyShowAllowed(
  paid: boolean,
  trialStartedAt: number | null,
  now = Date.now(),
): boolean {
  if (paid) return true;
  if (trialStartedAt === null) return false;
  if (trialStartedAt - now > TRIAL_CLOCK_SKEW_MS) return false;
  return now - trialStartedAt < ONLY_SHOW_TRIAL_MS;
}

/** Unified Tamis Pro entitlement check (paid one-time unlock or active 7-day trial). */
export const proAllowed = onlyShowAllowed;

/** Whole days left in a running trial, rounded up; 0 when no trial is running. */
export function trialDaysLeft(trialStartedAt: number | null, now = Date.now()): number {
  if (trialStartedAt === null || !onlyShowAllowed(false, trialStartedAt, now)) return 0;
  const left = trialStartedAt + ONLY_SHOW_TRIAL_MS - now;
  return Math.min(ONLY_SHOW_TRIAL_DAYS, Math.max(1, Math.ceil(left / DAY_MS)));
}

export type InstallDetails = { reason: string; previousVersion?: string };

/**
 * Whether to remove leftover ExtensionPay data. On install too: storage.sync can
 * bring the keys over from another device that ran 0.1.x.
 */
export function shouldClearLegacyPayData(details: InstallDetails): boolean {
  if (details.reason === "install") return true;
  if (details.reason !== "update") return false;
  const [major, minor] = (details.previousVersion ?? "").split(".").map(Number);
  if (!Number.isInteger(major) || !Number.isInteger(minor)) return true;
  return major === 0 && minor <= 1;
}
