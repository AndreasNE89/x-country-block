import { describe, expect, it, vi } from "vitest";
import { createWinRecorder, initRateCard, markRateCardDone, setUninstallSurvey } from "../src/background/rate-card.ts";
import {
  CHROME_WEB_STORE_ID,
  feedbackUrl,
  storeReviewUrl,
  storeTarget,
  uiLang,
  uninstallUrl,
} from "../src/shared/feedback.ts";
import {
  DAY_MS,
  isRateCardEligible,
  isRateCardFinished,
  isRateDoneMessage,
  LATER_MS,
  localDayKey,
  MAX_WIN_DAYS,
  MIN_AGE_MS,
  parseRateCard,
  RATE_CARD_KEY,
  RATE_DONE_MESSAGE,
  rateCardActed,
  rateCardActedFrom,
  rateCardDismissed,
  rateCardOnInstalled,
  recordWinDay,
  type RateCardRecord,
  WIN_THRESHOLD,
} from "../src/shared/rate-card.ts";

const NOW = 1_700_000_000_000;

function record(over: Partial<RateCardRecord> = {}): RateCardRecord {
  return { installedAt: NOW - MIN_AGE_MS, wins: WIN_THRESHOLD, winDays: [], state: "pending", dismissals: 0, ...over };
}

describe("rate card rules", () => {
  it("should start a fresh record on install", () => {
    expect(rateCardOnInstalled(undefined, "install", NOW)).toEqual({
      installedAt: NOW,
      wins: 0,
      winDays: [],
      state: "pending",
      dismissals: 0,
    });
  });

  it("should date an update with no record a week back, with no wins", () => {
    const next = rateCardOnInstalled(undefined, "update", NOW);
    expect(next?.installedAt).toBe(NOW - 7 * DAY_MS);
    expect(next?.wins).toBe(0);
    expect(isRateCardEligible(next, NOW)).toBe(false);
  });

  it("should never reset an existing record", () => {
    const existing = record({ state: "done" });
    expect(rateCardOnInstalled(existing, "install", NOW)).toBeNull();
    expect(rateCardOnInstalled(existing, "update", NOW)).toBeNull();
    expect(rateCardOnInstalled(undefined, "chrome_update", NOW)).toBeNull();
  });

  it("should wait seven days after install", () => {
    expect(isRateCardEligible(record({ installedAt: NOW - MIN_AGE_MS + 1 }), NOW)).toBe(false);
    expect(isRateCardEligible(record({ installedAt: NOW - MIN_AGE_MS }), NOW)).toBe(true);
  });

  it("should need five win days", () => {
    expect(isRateCardEligible(record({ wins: WIN_THRESHOLD - 1 }), NOW)).toBe(false);
    expect(isRateCardEligible(record({ wins: WIN_THRESHOLD }), NOW)).toBe(true);
    expect(WIN_THRESHOLD).toBe(5);
  });

  it("should not show for done, never, or a later still in the future", () => {
    expect(isRateCardEligible(null, NOW)).toBe(false);
    expect(isRateCardEligible(record({ state: "done" }), NOW)).toBe(false);
    expect(isRateCardEligible(record({ state: "never" }), NOW)).toBe(false);
    expect(isRateCardEligible(record({ state: "later", laterUntil: NOW + 1 }), NOW)).toBe(false);
    expect(isRateCardEligible(record({ state: "later", laterUntil: NOW }), NOW)).toBe(true);
  });

  it("should come back in 30 days after one Not now, and never after the second", () => {
    const first = rateCardDismissed(record(), NOW);
    expect(first).toMatchObject({ state: "later", laterUntil: NOW + LATER_MS, dismissals: 1 });
    expect(isRateCardEligible(first, NOW + LATER_MS - 1)).toBe(false);
    expect(isRateCardEligible(first, NOW + LATER_MS)).toBe(true);
    const second = rateCardDismissed(first, NOW + LATER_MS);
    expect(second.state).toBe("never");
    expect(second.dismissals).toBe(2);
    expect(isRateCardEligible(second, NOW + 10 * LATER_MS)).toBe(false);
  });

  it("should be done after Rate it or Something's off", () => {
    expect(rateCardActed(record()).state).toBe("done");
  });

  it("should be done after the thank-you page's links, and leave a finished card alone", () => {
    expect(rateCardActedFrom(record({ wins: 1, state: "later", laterUntil: NOW + DAY_MS }), NOW)).toEqual(
      record({ wins: 1, state: "done", laterUntil: NOW + DAY_MS }),
    );
    expect(rateCardActedFrom(undefined, NOW)).toEqual({
      installedAt: NOW - MIN_AGE_MS,
      wins: 0,
      winDays: [],
      state: "done",
      dismissals: 0,
    });
    expect(rateCardActedFrom(record({ state: "done" }), NOW)).toBeNull();
    expect(rateCardActedFrom(record({ state: "never", dismissals: 2 }), NOW)).toBeNull();
  });

  it("should call the card finished only when it will never ask again", () => {
    expect(isRateCardFinished(record({ state: "done" }))).toBe(true);
    expect(isRateCardFinished(record({ state: "never" }))).toBe(true);
    expect(isRateCardFinished(record())).toBe(false);
    expect(isRateCardFinished(record({ state: "later" }))).toBe(false);
    expect(isRateCardFinished(undefined)).toBe(false);
    expect(isRateCardFinished({ state: "done" })).toBe(false);
  });

  it("should recognise only the rate-done message", () => {
    expect(isRateDoneMessage({ type: RATE_DONE_MESSAGE })).toBe(true);
    expect(isRateDoneMessage({ type: "xcb-verify" })).toBe(false);
    expect(isRateDoneMessage(RATE_DONE_MESSAGE)).toBe(false);
    expect(isRateDoneMessage(null)).toBe(false);
  });

  it("should count each local day once and keep only the last ten", () => {
    let current: RateCardRecord | null = record({ wins: 0 });
    current = recordWinDay(current, "2026-11-01", NOW);
    expect(current?.wins).toBe(1);
    expect(recordWinDay(current, "2026-11-01", NOW)).toBeNull();
    for (let day = 2; day <= 14; day += 1) {
      current = recordWinDay(current, `2026-11-${String(day).padStart(2, "0")}`, NOW) ?? current;
    }
    expect(current?.wins).toBe(14);
    expect(current?.winDays).toHaveLength(MAX_WIN_DAYS);
    expect(current?.winDays?.[0]).toBe("2026-11-05");
  });

  it("should start a migrated record when a win lands before any record", () => {
    const next = recordWinDay(undefined, "2026-11-01", NOW);
    expect(next).toMatchObject({ installedAt: NOW - MIN_AGE_MS, wins: 1, winDays: ["2026-11-01"], state: "pending" });
  });

  it("should use the local calendar day", () => {
    const local = new Date(2026, 0, 2, 23, 30).getTime();
    expect(localDayKey(local)).toBe("2026-01-02");
  });

  it("should drop unreadable records", () => {
    expect(parseRateCard(null)).toBeNull();
    expect(parseRateCard({ installedAt: "x", state: "pending" })).toBeNull();
    expect(parseRateCard({ installedAt: 1, state: "maybe" })).toBeNull();
    expect(parseRateCard({ installedAt: 1, state: "later" })).toEqual({
      installedAt: 1,
      wins: 0,
      state: "later",
      dismissals: 0,
    });
  });
});

describe("feedback links", () => {
  it("should build the uninstall and feedback URLs", () => {
    expect(uninstallUrl("0.2.0", "nb-NO")).toBe(
      "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/bye?ext=tamis&v=0.2.0&lang=nb",
    );
    expect(feedbackUrl("0.2.0", "en-US")).toBe(
      "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/feedback?ext=tamis&v=0.2.0&lang=en",
    );
    expect(uiLang("")).toBe("en");
  });

  it("should send each browser to its own store", () => {
    expect(storeReviewUrl("chrome", "abc")).toBe("https://chromewebstore.google.com/detail/abc/reviews");
    expect(storeReviewUrl("firefox", "x@y")).toBe("https://addons.mozilla.org/firefox/addon/x-country-block/reviews/");
    expect(storeReviewUrl("edge", "abc")).toBe("https://microsoftedge.microsoft.com/addons/detail/abc");
    expect(storeTarget(true, "Edg/120")).toBe("firefox");
    expect(storeTarget(false, "Mozilla/5.0 Chrome/120.0 Safari/537.36 Edg/120.0")).toBe("edge");
    expect(storeTarget(false, "Mozilla/5.0 Chrome/120.0 Safari/537.36")).toBe("chrome");
  });

  it("should send an Edge user who installed from the Chrome Web Store back there", () => {
    // Edge installs from the Chrome Web Store too, keeping the store's id; an Edge Add-ons page
    // for that id does not exist. Only an install with another id came from Edge Add-ons.
    const edge = "Mozilla/5.0 Chrome/120.0 Safari/537.36 Edg/120.0";
    expect(storeTarget(false, edge, CHROME_WEB_STORE_ID)).toBe("chrome");
    expect(storeTarget(false, edge, "edgeaddonsidxxxxxxxxxxxxxxxxxxxx")).toBe("edge");
    expect(storeTarget(false, "Mozilla/5.0 Chrome/120.0 Safari/537.36", "edgeaddonsidxxxxxxxxxxxxxxxxxxxx")).toBe("chrome");
  });
});

function makeStorage(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial };
  return {
    data,
    get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]))),
    set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(data, items)),
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("background rate card", () => {
  it("should record a win day once, and only for a real hide or highlight", async () => {
    const storage = makeStorage({ [RATE_CARD_KEY]: record({ wins: 0 }) });
    const recordWin = createWinRecorder({ storage, now: () => NOW });
    recordWin(0);
    await flush();
    expect(storage.get).not.toHaveBeenCalled();
    recordWin(3);
    recordWin(4);
    recordWin(9);
    await flush();
    expect(storage.get).toHaveBeenCalledTimes(1);
    expect(storage.set).toHaveBeenCalledTimes(1);
    expect((storage.data[RATE_CARD_KEY] as RateCardRecord).wins).toBe(1);
  });

  it("should count the next day again", async () => {
    let now = NOW;
    const storage = makeStorage({ [RATE_CARD_KEY]: record({ wins: 0 }) });
    const recordWin = createWinRecorder({ storage, now: () => now });
    recordWin(1);
    await flush();
    now += DAY_MS;
    recordWin(1);
    await flush();
    expect((storage.data[RATE_CARD_KEY] as RateCardRecord).wins).toBe(2);
  });

  it("should start and never reset the record on install", async () => {
    const storage = makeStorage();
    await initRateCard({ storage, now: () => NOW }, "install");
    expect((storage.data[RATE_CARD_KEY] as RateCardRecord).installedAt).toBe(NOW);
    await initRateCard({ storage, now: () => NOW + DAY_MS }, "update");
    expect((storage.data[RATE_CARD_KEY] as RateCardRecord).installedAt).toBe(NOW);
  });

  it("should mark the card done from the thank-you page, writing only when it changes", async () => {
    const storage = makeStorage({ [RATE_CARD_KEY]: record() });
    await markRateCardDone({ storage, now: () => NOW });
    expect((storage.data[RATE_CARD_KEY] as RateCardRecord).state).toBe("done");
    await markRateCardDone({ storage, now: () => NOW });
    expect(storage.set).toHaveBeenCalledTimes(1);
  });

  it("should survive storage that fails", async () => {
    const storage = makeStorage();
    storage.get.mockRejectedValueOnce(new Error("gone"));
    await expect(markRateCardDone({ storage, now: () => NOW })).resolves.toBeUndefined();
    expect(storage.set).not.toHaveBeenCalled();
  });

  it("should set the uninstall survey, and do nothing where the API is missing", () => {
    const setUninstallURL = vi.fn(async () => undefined);
    setUninstallSurvey({ getManifest: () => ({ version: "0.2.0" }), setUninstallURL }, "de-DE");
    expect(setUninstallURL).toHaveBeenCalledWith(
      "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/bye?ext=tamis&v=0.2.0&lang=de",
    );
    expect(() => setUninstallSurvey({}, "en")).not.toThrow();
    expect(() =>
      setUninstallSurvey(
        {
          setUninstallURL: () => {
            throw new Error("nope");
          },
        },
        "en",
      ),
    ).not.toThrow();
  });
});
