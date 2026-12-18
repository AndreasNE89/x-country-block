import { feedbackUrl, storeReviewUrl, storeTarget, uiLang } from "../shared/feedback.ts";
import {
  isRateCardEligible,
  parseRateCard,
  RATE_CARD_KEY,
  rateCardActed,
  rateCardDismissed,
  type RateCardRecord,
} from "../shared/rate-card.ts";

export type RateCardOptions = {
  api: typeof chrome;
  doc: Document;
  now: () => number;
  signal: AbortSignal;
  /** True while an offer, payment message or page warning is on screen: the card waits. */
  blocked: () => boolean;
  /** Where focus goes after the card closes. */
  refocus: () => void;
  firefox?: boolean;
};

export type RateCardHandle = {
  paint: () => void;
  ready: Promise<void>;
};

/** The once-only "Enjoying Tamis?" card in the popup. */
export function mountRateCard(options: RateCardOptions): RateCardHandle {
  const { api, doc, now, signal } = options;
  const card = doc.getElementById("rate-card");
  const review = doc.getElementById("rate-review");
  const feedback = doc.getElementById("rate-feedback");
  const close = doc.getElementById("rate-close");
  if (!card || !review || !feedback || !close) return { paint: () => undefined, ready: Promise.resolve() };

  let record: RateCardRecord | null = null;

  function paint(): void {
    if (signal.aborted) return;
    card!.hidden = !isRateCardEligible(record, now()) || options.blocked();
  }

  function save(next: RateCardRecord): void {
    record = next;
    paint();
    void Promise.resolve(api.storage.local.set({ [RATE_CARD_KEY]: next })).catch(() => undefined);
  }

  function open(url: string): void {
    void Promise.resolve(api.tabs.create({ url })).catch(() => undefined);
  }

  function version(): string {
    try {
      return api.runtime?.getManifest?.().version ?? "";
    } catch {
      return "";
    }
  }

  function lang(): string {
    try {
      return uiLang(api.i18n?.getUILanguage?.() ?? doc.defaultView?.navigator.language);
    } catch {
      return "en";
    }
  }

  const listen = (node: HTMLElement, handler: () => void) =>
    node.addEventListener("click", handler, { signal });

  listen(review, () => {
    if (!record) return;
    const ua = doc.defaultView?.navigator.userAgent ?? "";
    open(storeReviewUrl(storeTarget(options.firefox ?? false, ua, api.runtime?.id), api.runtime?.id ?? ""));
    save(rateCardActed(record));
    options.refocus();
  });
  listen(feedback, () => {
    if (!record) return;
    open(options.firefox ? feedbackUrl(null, null) : feedbackUrl(version(), lang()));
    save(rateCardActed(record));
    options.refocus();
  });
  listen(close, () => {
    if (!record) return;
    save(rateCardDismissed(record, now()));
    options.refocus();
  });

  const ready = Promise.resolve(api.storage.local.get([RATE_CARD_KEY])).then(
    (stored) => {
      record = parseRateCard(stored[RATE_CARD_KEY]);
      paint();
    },
    () => undefined,
  );

  return { paint, ready };
}
