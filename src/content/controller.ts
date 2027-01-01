import { BADGE_MSG } from "../shared/badge.ts";
import { mergeStoredRows, type StoredUser, UserCache } from "../shared/cache.ts";
import { defaultCountryIndex } from "../shared/countries.ts";
import {
  aboutRouteHandle,
  aboutSheetSignals,
  type AboutSignals,
  type CardPaint,
  clearAllPaint,
  COLLAPSE_ATTR,
  ensureMarkStyles,
  findNotificationRows,
  findProfileIdentity,
  findTweetArticles,
  findUserCells,
  focalTweetId,
  handleFromProfileHeader,
  HIDE_ATTR,
  isPainted,
  KEY_ATTR,
  layoutBox,
  MARK_LABEL_CLASS,
  NO_PAINT,
  paintCard,
  PEEK_ATTR,
  screenNameFromElement,
  screenNameFromPath,
  SLIM_ATTR,
  surfaceForPath,
  syncThemeFlag,
  tweetIdFromArticle,
  userIdFromElement,
  viewerHandle,
} from "../shared/hide-dom.ts";
import { uiLanguage } from "../shared/i18n.ts";
import { isPingMessage, type PingResponse, type TabPreview } from "../shared/messages.ts";
import {
  ALL_SURFACES,
  effectiveExemptFollowing,
  effectiveFilterInaccurateLocation,
  effectiveFilterLocationMismatch,
  effectiveFilterQuotes,
  effectiveFilterReposts,
  SETTINGS_KEYS,
  surfaceEnabled,
} from "../shared/settings.ts";
import {
  type CountryIndex,
  HOOK_ACK,
  HOOK_INSTALLED,
  HOOK_LOOKUP,
  HOOK_READY,
  HOOK_SOURCE,
  type Settings,
  type UserRecord,
} from "../shared/types.ts";
import { addAllowedHandle, allowButtonHandle } from "./allow-handle.ts";
import {
  type CardKind,
  cardKey,
  notificationVerdict,
  type PageContext,
  paintFor,
  profileVerdict,
  type Sources,
  tweetVerdict,
  userCellVerdict,
  type Verdict,
} from "./decide.ts";
import { readHookMessage } from "./hook-message.ts";
import { PageCounter } from "./page-counter.ts";
import { parseStoredUsers, storedSeenAt } from "./records.ts";
import { type Anchor, captureAnchor, holdAnchor, scrollerFor, startsAboveViewBottom } from "./scroll-anchor.ts";
import { matchingActive, SettingsState } from "./settings-state.ts";
import { TweetStore } from "./tweet-store.ts";
import { UserPersister } from "./user-store.ts";

export const USER_LIMIT = 10_000;
export const TWEET_LIMIT = 10_000;
/** How often an open tab re-checks time-based settings (the Focus mode trial ending). */
export const SETTINGS_TICK_MS = 60_000;

type StorageArea = typeof chrome.storage.local;
type Runtime = Pick<typeof chrome.runtime, "sendMessage" | "getManifest" | "onMessage"> & { id?: string };

export type ContentDeps = {
  win: Window;
  doc: Document;
  area: StorageArea | null;
  runtime: Runtime | null;
  /** chrome.extension.inIncognitoContext: nothing is written to disk in private windows. */
  incognito: boolean;
  now?: () => number;
  raf?: (cb: () => void) => unknown;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  setRepeat?: (fn: () => void, ms: number) => unknown;
  clearRepeat?: (handle: unknown) => void;
};

type CardItem = { el: HTMLElement; kind: CardKind };
type Painted = { key: string | null; gen: number; paint: CardPaint };
type Change = { el: HTMLElement; paint: CardPaint; key: string | null };

/** Routes where account rows are pickers or settings, not lists to filter. */
const NO_USER_CELL_ROUTES = /^\/(?:messages|i\/chat|settings|compose|i\/flow)(?:\/|$)/;

function heightClass(el: HTMLElement): string {
  if (el.hasAttribute(SLIM_ATTR)) return "slim";
  if (el.hasAttribute(HIDE_ATTR)) return "hidden";
  if (el.hasAttribute(PEEK_ATTR)) return "labelled";
  for (const child of el.children) if (child.classList.contains(MARK_LABEL_CLASS)) return "labelled";
  return "shown";
}

function paintHeightClass(paint: CardPaint): string {
  switch (paint.kind) {
    case "none":
      return "shown";
    case "hide":
      return "hidden";
    case "slim":
      return "slim";
    case "peek":
      return "labelled";
    case "mark":
      return paint.label ? "labelled" : "shown";
    default: {
      const _never: never = paint;
      return _never;
    }
  }
}

/**
 * The content script: keeps what the hook reports, decides every post, notification and account
 * row on the page, and paints the result. Every entry point fails open: an error leaves X as is.
 */
export class ContentController {
  private readonly users = new UserCache(USER_LIMIT);
  private readonly tweets = new TweetStore(TWEET_LIMIT);
  private readonly counter = new PageCounter();
  private readonly painted = new WeakMap<HTMLElement, Painted>();
  private readonly persister: UserPersister;
  private readonly state: SettingsState;
  private cachedIndex: CountryIndex | null = null;
  private readonly observer: MutationObserver;
  private readonly now: () => number;
  private readonly raf: (cb: () => void) => unknown;
  private hookPort: MessagePort | null = null;
  private readonly lookupRequested = new Set<string>();
  private readonly peekedKeys = new Set<string>();
  private readonly followedFilteredKeys = new Set<string>();
  private readonly quoteFilteredKeys = new Set<string>();
  private readonly repostFilteredKeys = new Set<string>();
  private readonly inaccurateKeys = new Set<string>();
  private readonly mismatchKeys = new Set<string>();
  private readonly andMatchKeys = new Set<string>();
  private gen = 0;
  private scheduled = false;
  private stopped = false;
  private about: AboutSignals | null = null;
  private aboutJson = "null";
  private contextKey = "";
  private tick: unknown = null;

  constructor(private readonly deps: ContentDeps) {
    this.now = deps.now ?? (() => Date.now());
    const win = deps.win;
    this.raf =
      deps.raf ??
      (typeof win.requestAnimationFrame === "function"
        ? (cb) => win.requestAnimationFrame(() => cb())
        : (cb) => win.setTimeout(cb, 16));
    this.state = new SettingsState(this.now());
    this.persister = new UserPersister({
      area: deps.area,
      now: this.now,
      setTimer: deps.setTimer ?? ((fn, ms) => win.setTimeout(fn, ms)),
      clearTimer: deps.clearTimer ?? ((handle) => win.clearTimeout(handle as number)),
    });
    this.observer = new MutationObserver((records) => this.onMutations(records));
  }

  private get index(): CountryIndex {
    this.cachedIndex ??= defaultCountryIndex(uiLanguage());
    return this.cachedIndex;
  }

  get settings(): Settings {
    return this.state.current;
  }

  /** Posts hidden or marked on this page, as the badge and the popup show it. */
  get count(): number {
    return this.active() ? this.counter.count : 0;
  }

  get userCache(): UserCache {
    return this.users;
  }

  async start(): Promise<void> {
    const { win, doc } = this.deps;
    win.addEventListener("message", this.onWindowMessage);
    try {
      win.postMessage?.({ source: HOOK_SOURCE, type: HOOK_READY }, win.location.origin);
    } catch {
      // fail open
    }
    win.addEventListener("pagehide", this.onPageHide);
    doc.addEventListener("visibilitychange", this.onVisibility);
    doc.addEventListener("click", this.onClick, true);
    // href too: a node X reuses for another post may change only its links.
    try {
      if (doc.documentElement) {
        this.observer.observe(doc.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["href"],
        });
      }
    } catch {
      // fail open: observer unavailable
    }
    try {
      this.deps.runtime?.onMessage.addListener(this.onRuntimeMessage);
    } catch {
      // no runtime messaging (tests, extension context gone)
    }
    const setRepeat = this.deps.setRepeat ?? ((fn, ms) => win.setInterval(fn, ms));
    this.tick = setRepeat(() => this.refreshSettings(), SETTINGS_TICK_MS);
    await this.load();
  }

  /** Tear down and restore the page (the extension was reloaded or updated under this tab). */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const { win, doc } = this.deps;
    try {
      this.observer.disconnect();
    } catch {
      // ignore observer errors on teardown
    }
    win.removeEventListener("message", this.onWindowMessage);
    win.removeEventListener("pagehide", this.onPageHide);
    doc.removeEventListener("visibilitychange", this.onVisibility);
    doc.removeEventListener("click", this.onClick, true);
    if (this.tick !== null) (this.deps.clearRepeat ?? ((h) => win.clearInterval(h as number)))(this.tick);
    this.persister.setAllowed(false);
    if (this.hookPort) {
      try {
        this.hookPort.postMessage({ type: "hook-supersede" });
        this.hookPort.close();
      } catch {
        // ignore closed port
      }
      this.hookPort = null;
    }
    try {
      this.restoreAll();
    } catch {
      // nothing else to do
    }
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** Run a pass now instead of on the next frame (tests, and the first pass after load). */
  flushPass(): void {
    this.scheduled = false;
    this.pass();
  }

  private async load(): Promise<void> {
    const area = this.deps.area;
    if (area) {
      try {
        const raw = await area.get([...SETTINGS_KEYS, "userCache"]);
        const now = this.now();
        this.state.load(raw, now);
        const rows = mergeStoredRows(parseStoredUsers(raw.userCache, now), [], now);
        this.users.load(rows);
        this.persister.setStored(rows);
        area.onChanged.addListener(this.onStorageChanged);
        this.pruneStored(area, raw.userCache, rows);
      } catch {
        // fail open: defaults filter nothing
      }
    }
    this.settingsChanged();
  }

  /**
   * Write the stored accounts back without what the cache does not keep: expired rows, rows
   * without a location signal, rows from builds before 0.2.0 and anything past PERSIST_LIMIT.
   * This runs whether or not a filter is on, since it only deletes, and only when something was
   * dropped, so tabs that start together do not overwrite fresher writes for nothing. Nothing is
   * written from a private window.
   */
  private pruneStored(area: StorageArea, raw: unknown, kept: StoredUser[]): void {
    if (this.deps.incognito || raw === undefined) return;
    if (Array.isArray(raw) && raw.length === kept.length) return;
    try {
      const done = kept.length > 0 ? area.set({ userCache: kept }) : area.remove("userCache");
      void done.catch(() => {
        // extension context gone: the next tab prunes
      });
    } catch {
      // extension context invalidated
    }
  }

  private orphaned(): boolean {
    try {
      return !this.deps.runtime?.id;
    } catch {
      return true;
    }
  }

  private active(): boolean {
    return !this.stopped && matchingActive(this.state.current);
  }

  private settingsChanged(): void {
    this.gen += 1;
    this.counter.reset();
    this.resetPreview();
    this.peekedKeys.clear();
    this.persister.setAllowed(!this.deps.incognito && this.active());
    this.schedule();
  }

  private resetPreview(): void {
    this.followedFilteredKeys.clear();
    this.quoteFilteredKeys.clear();
    this.repostFilteredKeys.clear();
    this.inaccurateKeys.clear();
    this.mismatchKeys.clear();
    this.andMatchKeys.clear();
  }

  private refreshSettings(): void {
    if (this.stopped) return;
    if (this.orphaned()) {
      this.stop();
      return;
    }
    if (this.state.refresh(this.now())) this.settingsChanged();
  }

  private schedule(): void {
    if (this.scheduled || this.stopped) return;
    this.scheduled = true;
    this.raf(() => {
      if (!this.scheduled) return;
      this.scheduled = false;
      this.pass();
    });
  }

  private readonly onStorageChanged = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>): void => {
    if (this.stopped) return;
    try {
      const cache = changes.userCache;
      if (cache) {
        this.persister.setStored(cache.newValue);
        if (this.absorbStored(cache.newValue, cache.oldValue)) {
          this.gen += 1;
          if (this.active()) this.schedule();
        }
      }
      if (this.state.applyChanges(changes, this.now())) this.settingsChanged();
    } catch {
      // fail open on malformed storage event
    }
  };

  /**
   * Take in what another tab saved (an About page opened there, say), so this tab filters by it
   * without a reload. Only rows that differ from the previous stored copy are parsed; this tab's
   * own writes come back with the seenAt it already holds and change nothing.
   */
  private absorbStored(next: unknown, prev: unknown): boolean {
    if (!Array.isArray(next)) return false;
    const before = storedSeenAt(prev);
    const changed = next.filter((row: unknown) => {
      const { userId, seenAt } = (row ?? {}) as { userId?: unknown; seenAt?: unknown };
      return typeof userId !== "string" || before.get(userId) !== seenAt;
    });
    return changed.length > 0 && this.users.absorb(parseStoredUsers(changed, this.now()));
  }

  private readonly onWindowMessage = (event: MessageEvent): void => {
    if (this.stopped) return;
    try {
      if (this.orphaned()) {
        this.stop();
        return;
      }
      if (event.source === this.deps.win && event.origin === this.deps.win.location.origin) {
        const msg = event.data as { source?: unknown; type?: unknown } | null;
        if (msg?.source === HOOK_SOURCE && msg?.type === HOOK_INSTALLED) {
          const port = event.ports?.[0];
          if (port && !this.hookPort) {
            this.hookPort = port;
            port.onmessage = (portEvent) => this.absorbHookEvent(portEvent, true);
            try {
              port.postMessage({ type: HOOK_ACK });
            } catch {
              // ignore closed port
            }
            if (this.active()) this.schedule();
          }
          return;
        }
      }
      if (this.hookPort) return;
      this.absorbHookEvent(event, false);
    } catch {
      // fail open on unexpected window message
    }
  };

  private absorbHookEvent(event: MessageEvent, trustedPort: boolean): void {
    if (this.stopped) return;
    try {
      if (this.orphaned()) {
        this.stop();
        return;
      }
      const data = readHookMessage(event, this.deps.win, trustedPort);
      if (!data) return;
      const now = this.now();
      for (const user of data.users) this.persister.note(this.users.put(user, now));
      for (const tweet of data.tweets) this.tweets.put(tweet);
      this.gen += 1;
      if (this.active()) this.schedule();
    } catch {
      // fail open on malformed hook payload
    }
  }

  private onMutations(records: MutationRecord[]): void {
    if (!this.active()) return;
    try {
      for (const record of records) {
        // A card whose content changed (late render, node reuse) is decided again.
        const rawTarget = record.target as { closest?: unknown; parentElement?: Element | null } | null;
        const target =
          rawTarget && typeof rawTarget.closest === "function"
            ? (rawTarget as Element)
            : (rawTarget?.parentElement ?? null);
        const card =
          target && typeof target.closest === "function"
            ? target.closest(
                'article, [data-testid="tweet"], [data-testid="notification"], [data-testid="UserCell"], [data-testid="cellInnerDiv"]',
              )
            : null;
        if (card) this.painted.delete(card as HTMLElement);
      }
      this.schedule();
    } catch {
      // fail open: ignore layout drift during mutation handling
    }
  }

  private readonly onClick = (event: Event): void => {
    try {
      const target = event.target;
      const el = target instanceof Element ? target : null;
      const handle = allowButtonHandle(event);
      if (handle) {
        const card = el?.closest(`[${KEY_ATTR}]`);
        const key = card?.getAttribute(KEY_ATTR);
        if (key) this.peekedKeys.delete(key);
        const area = this.deps.area;
        if (area) {
          addAllowedHandle(area, handle).catch(() => {
            // extension context gone: nothing to update
          });
        }
        return;
      }
      if (!el) return;
      const collapseBtn = el.closest(`[${COLLAPSE_ATTR}]`);
      if (collapseBtn) {
        const card = collapseBtn.closest(`[${PEEK_ATTR}]`);
        if (card instanceof HTMLElement) {
          event.preventDefault();
          event.stopPropagation();
          const key = card.getAttribute(KEY_ATTR);
          if (key) this.peekedKeys.delete(key);
          this.painted.delete(card);
          this.schedule();
        }
        return;
      }
      const slim = el.closest(`[${SLIM_ATTR}]`);
      if (slim instanceof HTMLElement) {
        const key = slim.getAttribute(KEY_ATTR);
        if (key) {
          event.preventDefault();
          event.stopPropagation();
          this.peekedKeys.add(key);
          this.painted.delete(slim);
          this.schedule();
        }
      }
    } catch {
      // fail open on DOM click error
    }
  };

  private readonly onVisibility = (): void => {
    try {
      if (this.deps.doc.visibilityState === "hidden") this.persister.flush();
      else this.refreshSettings();
    } catch {
      // fail open
    }
  };

  private readonly onPageHide = (): void => {
    try {
      this.persister.flush();
    } catch {
      // fail open
    }
  };

  private previewSnapshot(pathname: string): TabPreview {
    const settings = this.state.current;
    const hasGeo = settings.hiddenCountryCodes.length > 0 || settings.hiddenRegionIds.length > 0;
    const hasLang = settings.hiddenLanguageCodes.length > 0;
    return {
      followedFiltered: this.followedFilteredKeys.size,
      quoteFiltered: this.quoteFilteredKeys.size,
      repostFiltered: this.repostFilteredKeys.size,
      inaccurateCount: this.inaccurateKeys.size,
      mismatchCount: this.mismatchKeys.size,
      andCount: hasGeo && hasLang && this.active() ? this.andMatchKeys.size : null,
      surface: surfaceForPath(pathname),
    };
  }

  private readonly onRuntimeMessage = (
    message: unknown,
    _sender: unknown,
    sendResponse: (response?: unknown) => void,
  ): void => {
    if (!isPingMessage(message) || this.stopped) return;
    let version = "";
    try {
      version = this.deps.runtime?.getManifest().version ?? "";
    } catch {
      // context gone
    }
    const response: PingResponse = { ok: true, count: this.count, version };
    if (message.preview === true) {
      response.preview = this.previewSnapshot(this.deps.win.location.pathname);
    }
    sendResponse(response);
  };

  private sources(): Sources {
    return {
      tweet: (id) => this.tweets.get(id),
      userById: (id) => this.users.peek(id),
      userByHandle: (handle) => this.users.byScreenName(handle),
    };
  }

  private pass(): void {
    if (this.stopped) return;
    if (this.orphaned()) {
      this.stop();
      return;
    }
    const { doc, win } = this.deps;
    try {
      if (!this.active()) {
        this.restoreAll();
        this.counter.reset();
        this.resetPreview();
        this.peekedKeys.clear();
        this.sendBadge();
        return;
      }
      // A style an earlier build left in this tab (Firefox updates under open tabs) is replaced.
      ensureMarkStyles(doc, false);
      const pathname = win.location.pathname;
      if (this.counter.enterPage(pathname)) {
        this.gen += 1;
        this.resetPreview();
        this.peekedKeys.clear();
      }
      const surface = surfaceForPath(pathname);
      if (!surfaceEnabled(this.state.current, surface)) {
        this.restoreAll();
        this.counter.reset();
        this.resetPreview();
        this.sendBadge();
        return;
      }
      this.refreshAbout(pathname);
      const ctx: PageContext = {
        viewer: viewerHandle(doc)?.toLowerCase() ?? null,
        focalId: focalTweetId(pathname),
        about: this.about,
      };
      // The signed-in handle can render after the timeline; the focal post changes with the route.
      const contextKey = `${ctx.viewer}|${ctx.focalId}`;
      if (contextKey !== this.contextKey) {
        this.contextKey = contextKey;
        this.gen += 1;
      }
      this.paintCards(this.collect(pathname), ctx);
      this.paintHeader(pathname, ctx);
      this.sendBadge();
    } catch {
      // fail open: never break x.com
    } finally {
      // Drop the mutations this pass made itself.
      try {
        this.observer.takeRecords();
      } catch {
        // ignore observer errors
      }
    }
  }

  private collect(pathname: string): CardItem[] {
    const { doc } = this.deps;
    const items: CardItem[] = findTweetArticles(doc).map((el) => ({ el, kind: "tweet" as const }));
    if (pathname.startsWith("/notifications")) {
      for (const el of findNotificationRows(doc)) items.push({ el, kind: "notification" });
    }
    if (!NO_USER_CELL_ROUTES.test(pathname)) {
      for (const el of findUserCells(doc)) items.push({ el, kind: "user" });
    }
    return items;
  }

  private verdict(item: CardItem, ctx: PageContext): Verdict {
    const args = [ctx, this.sources(), this.state.current, this.index] as const;
    switch (item.kind) {
      case "tweet":
        return tweetVerdict(item.el, ...args);
      case "notification":
        return notificationVerdict(item.el, ...args);
      case "user":
        return userCellVerdict(item.el, ...args);
      default: {
        const _never: never = item.kind;
        return _never;
      }
    }
  }

  private paintCards(items: CardItem[], ctx: PageContext): void {
    const changes: Change[] = [];
    const settings = this.state.current;
    const hasGeo = settings.hiddenCountryCodes.length > 0 || settings.hiddenRegionIds.length > 0;
    const hasLang = settings.hiddenLanguageCodes.length > 0;
    const computeAndPreview = hasGeo && hasLang;
    const andSettings: Settings | null = computeAndPreview
      ? {
          ...settings,
          onlyShowUnlocked: true,
          matchLogic: "and",
          exemptFollowing: effectiveExemptFollowing(settings),
          filterQuotes: effectiveFilterQuotes(settings),
          filterReposts: effectiveFilterReposts(settings),
          filterInaccurateLocation: effectiveFilterInaccurateLocation(settings),
          filterLocationMismatch: effectiveFilterLocationMismatch(settings),
          enabledSurfaces: [...ALL_SURFACES],
        }
      : null;
    for (const item of items) {
      try {
        const key = cardKey(item.el, item.kind);
        const prev = this.painted.get(item.el);
        let paint: CardPaint;
        if (prev && prev.gen === this.gen && prev.key === key && isPainted(item.el, prev.paint, key)) {
          paint = prev.paint;
        } else {
          const verdict = key ? this.verdict(item, ctx) : null;
          const peeked = Boolean(key && this.peekedKeys.has(key));
          paint = key && verdict ? paintFor(verdict, item.kind, settings, peeked) : NO_PAINT;
          this.painted.set(item.el, { key, gen: this.gen, paint });
          if (!isPainted(item.el, paint, key)) changes.push({ el: item.el, paint, key });
          if (key && item.kind === "tweet" && verdict) {
            this.trackPreview(key, item.el, verdict, paint, ctx, andSettings);
          }
        }
        if (key && item.kind !== "user") this.counter.track(key, paint.kind !== "none");
        if (item.kind === "tweet") this.maybeRequestAboutLookup(item.el, paint, ctx);
      } catch {
        // fail open for this card
      }
    }
    this.applyChanges(items, changes);
  }

  private trackPreview(
    key: string,
    el: HTMLElement,
    verdict: Verdict,
    paint: CardPaint,
    ctx: PageContext,
    andSettings: Settings | null,
  ): void {
    const filtered = paint.kind !== "none";
    if (filtered && verdict.authorFollowing) this.followedFilteredKeys.add(key);
    else this.followedFilteredKeys.delete(key);
    if (filtered && verdict.quoteOnly) this.quoteFilteredKeys.add(key);
    else this.quoteFilteredKeys.delete(key);
    if (filtered && verdict.isRepost) this.repostFilteredKeys.add(key);
    else this.repostFilteredKeys.delete(key);
    if (verdict.authorInaccurate) this.inaccurateKeys.add(key);
    else this.inaccurateKeys.delete(key);
    if (verdict.authorMismatch) this.mismatchKeys.add(key);
    else this.mismatchKeys.delete(key);
    if (andSettings) {
      const andVerdict = tweetVerdict(el, ctx, this.sources(), andSettings, this.index);
      if (andVerdict.reason) this.andMatchKeys.add(key);
      else this.andMatchKeys.delete(key);
    }
  }

  /**
   * When country/region filtering is active and a signed-in user sees a post whose author has no
   * cached "Account based in" signal yet (and isn't already hidden or exempt), ask the MAIN-world
   * hook to run a rate-limited AboutAccountQuery lookup once per handle.
   */
  private maybeRequestAboutLookup(el: HTMLElement, paint: CardPaint, ctx: PageContext): void {
    const port = this.hookPort;
    if (!port || !ctx.viewer) return;
    const settings = this.state.current;
    const wantsAbout =
      settings.hiddenCountryCodes.length > 0 ||
      settings.hiddenRegionIds.length > 0 ||
      effectiveFilterInaccurateLocation(settings) ||
      effectiveFilterLocationMismatch(settings);
    if (!wantsAbout) return;
    const needsCheck =
      paint.kind === "none" ||
      (paint.kind === "slim" && paint.reason.includes("unknown"));
    if (!needsCheck) return;
    const id = tweetIdFromArticle(el);
    let record = id ? this.tweets.get(id) : undefined;
    if (record?.retweetedId) record = this.tweets.get(record.retweetedId) ?? record.retweeted ?? record;
    const domHandle = screenNameFromElement(el);
    const userId = record?.authorId ?? userIdFromElement(el);
    const author =
      (userId ? this.users.peek(userId) : undefined) ??
      (domHandle ? this.users.byScreenName(domHandle) : undefined);
    if (author?.basedIn || typeof author?.locationAccurate === "boolean") return;
    if (effectiveExemptFollowing(settings) && author?.following === true) return;
    const handle = author?.screenName || domHandle;
    if (!handle) return;
    const lower = handle.toLowerCase();
    if (lower === ctx.viewer || settings.allowedHandles.includes(lower)) return;
    if (this.lookupRequested.has(lower)) return;
    this.lookupRequested.add(lower);
    try {
      port.postMessage({ type: HOOK_LOOKUP, screenName: handle });
    } catch {
      // ignore closed port
    }
  }

  /**
   * Show every card again (paused, nothing ticked, the Focus trial over, or the script stopping)
   * through the same anchored path as any other paint, so the post being read stays in place;
   * then clear whatever else carries paint (the profile header, rows outside the collected set,
   * cells hidden by builds before 0.2.0).
   */
  private restoreAll(): void {
    const { doc, win } = this.deps;
    try {
      const items = this.collect(win.location.pathname);
      const changes: Change[] = items
        .filter((item) => !isPainted(item.el, NO_PAINT, null))
        .map((item) => ({ el: item.el, paint: NO_PAINT, key: null }));
      this.applyChanges(items, changes);
    } catch {
      // fail open: cleared below without holding the view
    }
    clearAllPaint(doc);
  }

  /** Paint `changes`, holding the post being read in place when cards above it change height. */
  private applyChanges(items: CardItem[], changes: Change[]): void {
    if (changes.length === 0) return;
    const { win, doc } = this.deps;
    // Cards below the visible area change without anything moving on screen; only when a card
    // above or in the reading area changes height is the post being read held in place.
    const shifting = changes.filter(
      (c) => heightClass(c.el) !== paintHeightClass(c.paint) && startsAboveViewBottom(layoutBox(c.el), null, win),
    );
    const resized = shifting.map((c) => layoutBox(c.el));
    let anchor: Anchor | null = null;
    if (shifting.length > 0) {
      const scroller = scrollerFor(shifting[0]!.el, win);
      const boxes = items.map((i) => layoutBox(i.el));
      const changing = new Set(changes.map((c) => layoutBox(c.el)));
      // Hold a post that stays as it is. When every post in view changes (a screen of Focus
      // mode's slim rows coming back), hold the top-most one that keeps a box: what changes
      // above it then moves off-screen instead of pushing it down.
      const vanishing = new Set(changes.filter((c) => c.paint.kind === "hide").map((c) => layoutBox(c.el)));
      anchor = captureAnchor(boxes, changing, scroller, win) ?? captureAnchor(boxes, vanishing, scroller, win);
    }
    for (const change of changes) {
      try {
        paintCard(change.el, change.paint, change.key);
      } catch {
        // fail open for this card
      }
    }
    if (changes.some((c) => c.paint.kind === "slim" || c.paint.kind === "peek")) syncThemeFlag(doc);
    if (anchor) holdAnchor(anchor, win, this.raf, 4, resized);
  }

  private paintHeader(pathname: string, ctx: PageContext): void {
    const { doc } = this.deps;
    const header = findProfileIdentity(doc);
    if (!header) return;
    const pageName = screenNameFromPath(pathname) ?? handleFromProfileHeader(doc);
    const key = pageName ? `p:${pageName.toLowerCase()}` : null;
    const prev = this.painted.get(header);
    if (prev && prev.gen === this.gen && prev.key === key && isPainted(header, prev.paint, key)) return;
    let paint: CardPaint = NO_PAINT;
    if (this.state.current.markOnly) {
      const verdict = profileVerdict(pageName, ctx, this.sources(), this.state.current, this.index);
      if (verdict.reason) paint = { kind: "mark", reason: verdict.reason, handle: null, label: false };
    }
    this.painted.set(header, { key, gen: this.gen, paint });
    paintCard(header, paint, key);
  }

  /** Read the open About sheet; remember what it adds to a known account (hook data wins). */
  private refreshAbout(pathname: string): void {
    const about = aboutRouteHandle(pathname) ? aboutSheetSignals(this.deps.doc, pathname) : null;
    const json = JSON.stringify(about);
    if (json === this.aboutJson) return;
    this.about = about;
    this.aboutJson = json;
    this.gen += 1;
    if (!about) return;
    const known = this.users.byScreenName(about.handle);
    const filled: UserRecord = {
      userId: known?.userId ?? `@${about.handle}`,
      screenName: known?.screenName ?? about.handle,
      location: known?.location ?? null,
      basedIn: known?.basedIn ?? about.basedIn,
      connectedVia: known?.connectedVia ?? about.connectedVia,
      lang: known?.lang ?? null,
      locationAccurate: known?.locationAccurate ?? (known?.basedIn ? null : about.locationAccurate),
    };
    this.persister.note(this.users.put(filled, this.now()));
  }

  private sendBadge(): void {
    const count = this.counter.takeUpdate();
    if (count === null) return;
    try {
      const sent = this.deps.runtime?.sendMessage({ type: BADGE_MSG, count });
      if (sent && typeof (sent as Promise<unknown>).catch === "function") {
        (sent as Promise<unknown>).catch(() => {
          // no background listening
        });
      }
    } catch {
      // extension context gone
    }
  }
}
