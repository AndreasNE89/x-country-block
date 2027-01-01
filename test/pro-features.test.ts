import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFocusRecorder } from "../src/background/rate-card.ts";
import { ContentController } from "../src/content/controller.ts";
import { readHookMessage } from "../src/content/hook-message.ts";
import { parseStoredUsers, sanitizeUser } from "../src/content/records.ts";
import { startPopup, type PopupHandle } from "../src/popup/app.ts";
import { applyPresetPatch, presetMatchesSettings, removePreset, savePreset } from "../src/popup/presets.ts";
import { priceLine, unlockLabel } from "../src/popup/pro.ts";
import { mergeStoredRows, UserCache } from "../src/shared/cache.ts";
import { defaultCountryIndex } from "../src/shared/countries.ts";
import {
  ALLOW_ATTR,
  COLLAPSE_ATTR,
  HIDE_ATTR,
  MARK_CSS,
  PEEK_ATTR,
  SLIM_ATTR,
  surfaceForPath,
} from "../src/shared/hide-dom.ts";
import { PRO_PRICE_LABEL } from "../src/shared/license.ts";
import { actionReason, cardDecision, tweetDecision } from "../src/shared/match.ts";
import { PING_MSG, type PingResponse } from "../src/shared/messages.ts";
import { parseGraphQL } from "../src/shared/parse-graphql.ts";
import { FOCUS_TRIAL_KEY } from "../src/shared/rate-card.ts";
import {
  ALL_SURFACES,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  exportSettingsBackup,
  MAX_PRESETS,
  parseSettings,
  parseSettingsBackup,
} from "../src/shared/settings.ts";
import { HOOK_ACK, HOOK_INSTALLED, HOOK_LOOKUP, HOOK_SOURCE, HOOK_VERSION, type TweetRecord, type UserRecord } from "../src/shared/types.ts";

const NOW = 1_800_000_000_000;
const index = defaultCountryIndex();
const HTML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/popup/popup.html"), "utf8");
const BODY = (/<body[^>]*>([\s\S]*)<\/body>/.exec(HTML)?.[1] ?? "").replace(/<script[\s\S]*?<\/script>/g, "");

function user(partial: Partial<UserRecord> & Pick<UserRecord, "userId">): UserRecord {
  return {
    screenName: null,
    location: null,
    basedIn: null,
    connectedVia: null,
    lang: null,
    ...partial,
  };
}

function tweet(partial: Partial<TweetRecord> & Pick<TweetRecord, "tweetId">): TweetRecord {
  return { lang: null, authorId: null, place: null, quoted: null, retweeted: null, ...partial };
}

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;

function memoryArea(initial: Record<string, unknown>) {
  const data: Record<string, unknown> = structuredClone(initial);
  const listeners: ((changes: Changes) => void)[] = [];
  return {
    data,
    get: vi.fn(async (keys: string[] | readonly string[]) =>
      Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, structuredClone(data[k])])),
    ),
    set: vi.fn(async (items: Record<string, unknown>) => {
      const changes: Changes = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: data[key], newValue: structuredClone(value) };
        data[key] = structuredClone(value);
      }
      for (const cb of listeners) cb(changes);
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      for (const key of typeof keys === "string" ? [keys] : keys) delete data[key];
    }),
    onChanged: { addListener: (cb: (changes: Changes) => void) => listeners.push(cb) },
  };
}

async function setupController(stored: Record<string, unknown>, path = "/home") {
  window.history.pushState({}, "", path);
  const area = memoryArea(stored);
  const frames: (() => void)[] = [];
  const timers: (() => void)[] = [];
  let onRuntimeMessage: ((m: unknown, s: unknown, r: (x?: unknown) => void) => unknown) | null = null;
  const runtime = {
    id: "ext",
    sendMessage: vi.fn(() => Promise.resolve()),
    getManifest: () => ({ version: "0.5.1", name: "Tamis" }),
    onMessage: { addListener: (cb: typeof onRuntimeMessage) => (onRuntimeMessage = cb) },
  };
  const controller = new ContentController({
    win: window,
    doc: document,
    area: area as unknown as typeof chrome.storage.local,
    runtime: runtime as unknown as typeof chrome.runtime,
    incognito: false,
    now: () => NOW,
    raf: (cb) => frames.push(cb),
    setTimer: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimer: () => {
      timers.length = 0;
    },
    setRepeat: () => 1,
    clearRepeat: () => {},
  });
  await controller.start();
  const frame = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 5 && frames.length; i += 1) for (const cb of frames.splice(0)) cb();
  };
  await frame();
  const post = (users: UserRecord[], tweets: TweetRecord[]) => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { source: HOOK_SOURCE, type: "graphql", v: HOOK_VERSION, users, tweets },
        origin: window.location.origin,
        source: window,
      }),
    );
  };
  const ping = (preview = false): PingResponse => {
    let response: unknown;
    onRuntimeMessage?.(preview ? { type: PING_MSG, preview: true } : { type: PING_MSG }, {}, (r) => (response = r));
    return response as PingResponse;
  };
  return {
    controller,
    area,
    frame,
    post,
    ping,
    flushTimers: () => {
      for (const fn of timers.splice(0)) fn();
    },
  };
}

let activeController: ContentController | null = null;
let activePopup: PopupHandle | null = null;

afterEach(() => {
  activeController?.stop();
  activeController = null;
  activePopup?.dispose();
  activePopup = null;
  document.body.innerHTML = "";
});

describe("Passive GraphQL following & memory-only cache boundary", () => {
  it("extracts relationship_perspectives.following and legacy.following without inventing values", () => {
    const parsed = parseGraphQL({
      entries: [
        {
          __typename: "User",
          rest_id: "1",
          legacy: null,
          core: { screen_name: "friend" },
          location: { location: "Mumbai, India" },
          relationship_perspectives: { following: true },
        },
        {
          __typename: "User",
          rest_id: "2",
          legacy: { screen_name: "stranger", location: "Oslo", following: false },
        },
        {
          __typename: "User",
          rest_id: "3",
          legacy: { screen_name: "unknown", location: "Paris" },
        },
      ],
    });
    expect(parsed.users.find((u) => u.userId === "1")?.following).toBe(true);
    expect(parsed.users.find((u) => u.userId === "2")?.following).toBe(false);
    expect("following" in (parsed.users.find((u) => u.userId === "3") ?? {})).toBe(false);
  });

  it("keeps following in memory only and NEVER persists it to userCache", async () => {
    const cache = new UserCache(10);
    const saved = cache.put(user({ userId: "1", screenName: "friend", location: "Mumbai", following: true }), NOW);
    expect(cache.peek("1")?.following).toBe(true);
    expect(saved).not.toBeNull();
    expect("following" in saved!).toBe(false);

    // Changing only `following` does not trigger a pointless disk write.
    expect(cache.put(user({ userId: "1", screenName: "friend", location: "Mumbai", following: false }), NOW + 100)).toBeNull();
    expect(cache.peek("1")?.following).toBe(false);

    // mergeStoredRows and parseStoredUsers always strip `following`.
    const merged = mergeStoredRows(
      [],
      [{ ...user({ userId: "1", location: "Mumbai", following: true }), seenAt: NOW }],
      NOW,
    );
    expect(merged).toHaveLength(1);
    expect("following" in merged[0]!).toBe(false);

    const fromDisk = parseStoredUsers(
      [{ ...user({ userId: "1", location: "Mumbai", following: true }), seenAt: NOW }],
      NOW,
    );
    expect(fromDisk).toHaveLength(1);
    expect("following" in fromDisk[0]!).toBe(false);

    // Live hook boundary accepts boolean following on HOOK_VERSION 3 and rejects v2.
    expect(sanitizeUser({ userId: "1", following: true })?.following).toBe(true);
    const msgV3 = {
      data: { source: HOOK_SOURCE, type: "graphql", v: HOOK_VERSION, users: [{ userId: "1", following: true }], tweets: [] },
      origin: window.location.origin,
      source: window,
    };
    expect(readHookMessage(msgV3, window)?.users[0]?.following).toBe(true);
    expect(readHookMessage({ ...msgV3, data: { ...msgV3.data, v: 2 } }, window)).toBeNull();

    // End-to-end controller flush never writes `following` into chrome.storage.local["userCache"].
    document.body.innerHTML = `<nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>`;
    const h = await setupController({ hiddenCountryCodes: ["IN"] });
    activeController = h.controller;
    h.post([user({ userId: "10", screenName: "friend", location: "Mumbai, India", following: true })], []);
    h.flushTimers();
    await h.frame();
    const persisted = h.area.data.userCache as Array<Record<string, unknown>>;
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.location).toBe("Mumbai, India");
    expect("following" in persisted[0]!).toBe(false);
  });
});

describe("Compound Place + Language (AND) & Hide-mode Quote rules", () => {
  it("requires both place and language in AND mode when both are ticked (Pro only)", () => {
    const oslo = user({ userId: "1", location: "Oslo, Norway" });
    const london = user({ userId: "2", location: "London, UK" });

    const proAndHide = parseSettings(
      { hiddenCountryCodes: ["NO"], hiddenLanguageCodes: ["en"], matchLogic: "and", onlyShowPaid: true },
      NOW,
    );
    expect(actionReason(tweetDecision(tweet({ tweetId: "1", authorId: "1", lang: "en" }), oslo, proAndHide, index), proAndHide)).toContain(
      "Norway",
    );
    expect(actionReason(tweetDecision(tweet({ tweetId: "2", authorId: "1", lang: "no" }), oslo, proAndHide, index), proAndHide)).toBeNull();
    expect(actionReason(tweetDecision(tweet({ tweetId: "3", authorId: "2", lang: "en" }), london, proAndHide, index), proAndHide)).toBeNull();

    // Locked falls back to OR.
    const lockedAndHide = parseSettings(
      { hiddenCountryCodes: ["NO"], hiddenLanguageCodes: ["en"], matchLogic: "and", onlyShowPaid: false },
      NOW,
    );
    expect(actionReason(tweetDecision(tweet({ tweetId: "3", authorId: "2", lang: "en" }), london, lockedAndHide, index), lockedAndHide)).toContain(
      "English",
    );

    // Focus mode + AND keeps only EU+en (plus EU no-language photo/emoji posts).
    const proAndFocus = parseSettings(
      { hiddenRegionIds: ["EU"], hiddenLanguageCodes: ["en"], filterMode: "only", matchLogic: "and", onlyShowPaid: true },
      NOW,
    );
    const paris = user({ userId: "3", location: "Paris, France" });
    expect(actionReason(tweetDecision(tweet({ tweetId: "10", authorId: "3", lang: "en" }), paris, proAndFocus, index), proAndFocus)).toBeNull();
    expect(actionReason(tweetDecision(tweet({ tweetId: "11", authorId: "3", lang: "zxx" }), paris, proAndFocus, index), proAndFocus)).toBeNull();
    expect(actionReason(tweetDecision(tweet({ tweetId: "12", authorId: "3", lang: "fr" }), paris, proAndFocus, index), proAndFocus)).toBe(
      "Not in your Focus picks",
    );
    expect(actionReason(tweetDecision(tweet({ tweetId: "13", authorId: "2", lang: "en" }), london, proAndFocus, index), proAndFocus)).toBe(
      "Not in your Focus picks",
    );
  });

  it("honors filterQuotes=false only when Pro is unlocked", () => {
    const users = new Map<string, UserRecord>([
      ["1", user({ userId: "1", location: "Oslo, Norway" })],
      ["2", user({ userId: "2", location: "Mumbai, India" })],
    ]);
    const outer = tweet({
      tweetId: "1",
      authorId: "1",
      lang: "en",
      quoted: tweet({ tweetId: "2", authorId: "2", lang: "en" }),
    });
    const proNoQuotes = parseSettings({ hiddenCountryCodes: ["IN"], filterQuotes: false, onlyShowPaid: true }, NOW);
    expect(cardDecision(outer, users, proNoQuotes, index).hit).toBeNull();

    const lockedNoQuotes = parseSettings({ hiddenCountryCodes: ["IN"], filterQuotes: false, onlyShowPaid: false }, NOW);
    expect(cardDecision(outer, users, lockedNoQuotes, index).hit).toContain("Quotes a match");
  });
});

describe("Auto-exempt Following, Surfaces, Reposts, Click-to-Peek & Live Preview", () => {
  it("classifies X routes into surfaces", () => {
    expect(surfaceForPath("/home")).toBe("home");
    expect(surfaceForPath("/")).toBe("home");
    expect(surfaceForPath("/alice/status/12345")).toBe("replies");
    expect(surfaceForPath("/search")).toBe("search");
    expect(surfaceForPath("/explore")).toBe("search");
    expect(surfaceForPath("/notifications/mentions")).toBe("notifications");
    expect(surfaceForPath("/alice")).toBe("profiles");
    expect(surfaceForPath("/i/lists/999")).toBeNull();
  });

  it("exempts followed authors in Pro, skips AboutAccountQuery for them, and reports live preview counts when locked", async () => {
    document.body.innerHTML = `
      <nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>
      <div data-testid="cellInnerDiv"><article id="a1"><a href="/friend/status/1">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a2"><a href="/stranger/status/2">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a3"><a href="/olav/status/3">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a4"><div data-testid="socialContext"><a href="/olav">Olav reposted</a></div><a href="/stranger/status/4">x</a></article></div>
    `;
    const h = await setupController({
      hiddenCountryCodes: ["IN"],
      hiddenLanguageCodes: ["fr"],
      onlyShowPaid: false,
    });
    activeController = h.controller;
    const friend = user({ userId: "10", screenName: "friend", location: "Mumbai, India", following: true });
    const stranger = user({ userId: "11", screenName: "stranger", location: "Delhi, India", following: false });
    const olav = user({ userId: "12", screenName: "olav", location: "Oslo, Norway", following: false });
    h.post(
      [friend, stranger, olav],
      [
        tweet({ tweetId: "1", authorId: "10", lang: "fr" }),
        tweet({ tweetId: "2", authorId: "11", lang: "en" }),
        tweet({ tweetId: "3", authorId: "12", lang: "en", quotedId: "2" }),
        tweet({ tweetId: "4", authorId: "11", lang: "en" }),
      ],
    );
    await h.frame();

    // Locked: all 4 hidden (friend + stranger + quote + repost).
    expect(document.getElementById("a1")!.hasAttribute(HIDE_ATTR)).toBe(true);
    expect(document.getElementById("a3")!.hasAttribute(HIDE_ATTR)).toBe(true);
    expect(document.getElementById("a4")!.hasAttribute(HIDE_ATTR)).toBe(true);

    // Plain ping preserves legacy shape; preview ping returns live preview counts.
    expect(h.ping(false)).toEqual({ ok: true, count: 4, version: "0.5.1" });
    const withPreview = h.ping(true);
    expect(withPreview.preview).toEqual({
      followedFiltered: 1,
      quoteFiltered: 1,
      repostFiltered: 1,
      inaccurateCount: 0,
      mismatchCount: 0,
      andCount: 1,
      surface: "home",
    });

    // Unlock Pro with exemptFollowing + filterQuotes=false + filterReposts=false -> only a2 stays hidden!
    await h.area.set({ onlyShowPaid: true, exemptFollowing: true, filterQuotes: false, filterReposts: false });
    await h.frame();
    expect(document.getElementById("a1")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(document.getElementById("a2")!.hasAttribute(HIDE_ATTR)).toBe(true);
    expect(document.getElementById("a3")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(document.getElementById("a4")!.hasAttribute(HIDE_ATTR)).toBe(false);
  });

  it("skips AboutAccountQuery lookups for followed accounts when exemptFollowing is active", async () => {
    document.body.innerHTML = `<nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>`;
    const h = await setupController({
      hiddenCountryCodes: ["IN"],
      exemptFollowing: true,
      onlyShowPaid: true,
    });
    activeController = h.controller;

    // Bind a MessageChannel port like hook.js does so we can observe HOOK_LOOKUP requests.
    const lookups: string[] = [];
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => {
      const msg = event.data as { type?: string; screenName?: string };
      if (msg.type === HOOK_LOOKUP && msg.screenName) lookups.push(msg.screenName);
    };
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { source: HOOK_SOURCE, type: HOOK_INSTALLED, token: "t1" },
        origin: window.location.origin,
        source: window,
        ports: [channel.port2],
      }),
    );
    await h.frame();
    // Real X order: GraphQL payload arrives with UserRecord.following before React paints the timeline cards.
    channel.port1.postMessage({
      source: HOOK_SOURCE,
      type: "graphql",
      v: HOOK_VERSION,
      users: [
        user({ userId: "20", screenName: "friend_noloc", following: true }),
        user({ userId: "21", screenName: "stranger_noloc", following: false }),
      ],
      tweets: [
        tweet({ tweetId: "1", authorId: "20", lang: "en" }),
        tweet({ tweetId: "2", authorId: "21", lang: "en" }),
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div data-testid="cellInnerDiv"><article id="a1"><a href="/friend_noloc/status/1">x</a></article></div>` +
        `<div data-testid="cellInnerDiv"><article id="a2"><a href="/stranger_noloc/status/2">x</a></article></div>`,
    );
    await h.frame();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(lookups).toEqual(["stranger_noloc"]);
    expect(lookups).not.toContain("friend_noloc");
    channel.port1.close();
  });

  it("respects per-surface scoping in Pro and restores cards on disabled surfaces", async () => {
    document.body.innerHTML = `
      <nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>
      <div data-testid="cellInnerDiv"><article id="a1"><a href="/carol/status/1">x</a></article></div>
    `;
    const h = await setupController(
      {
        hiddenCountryCodes: ["IN"],
        onlyShowPaid: true,
        enabledSurfaces: ["home", "search"],
        userCache: [{ ...user({ userId: "10", screenName: "carol", location: "Mumbai, India" }), seenAt: NOW }],
      },
      "/carol",
    );
    activeController = h.controller;
    // On /carol (profiles), disabled -> visible.
    expect(document.getElementById("a1")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(h.controller.count).toBe(0);

    // Enable profiles -> hidden immediately.
    await h.area.set({ enabledSurfaces: [...ALL_SURFACES] });
    await h.frame();
    expect(document.getElementById("a1")!.hasAttribute(HIDE_ATTR)).toBe(true);
    expect(h.controller.count).toBe(1);
  });

  it("supports Click-to-Peek, Collapse, and Always-show @handle on Focus slim rows", async () => {
    document.body.innerHTML = `
      <nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>
      <div data-testid="cellInnerDiv"><article id="a1"><a href="/carol/status/1">x</a></article></div>
    `;
    const h = await setupController({
      hiddenCountryCodes: ["NO"],
      filterMode: "only",
      onlyShowPaid: true,
      userCache: [{ ...user({ userId: "10", screenName: "carol", location: "Mumbai, India" }), seenAt: NOW }],
    });
    activeController = h.controller;
    const card = document.getElementById("a1")!;
    expect(card.hasAttribute(SLIM_ATTR)).toBe(true);
    expect(card.hasAttribute("inert")).toBe(false);
    expect(MARK_CSS).not.toContain("pointer-events:none");

    // Click collapsed slim row -> peeks card with Always-show and Collapse buttons.
    card.click();
    await h.frame();
    expect(card.hasAttribute(SLIM_ATTR)).toBe(false);
    expect(card.hasAttribute(PEEK_ATTR)).toBe(true);
    expect(card.querySelector(`[${ALLOW_ATTR}]`)?.getAttribute(ALLOW_ATTR)).toBe("carol");
    const collapseBtn = card.querySelector(`[${COLLAPSE_ATTR}]`) as HTMLButtonElement;
    expect(collapseBtn).not.toBeNull();

    // Click Collapse -> returns cleanly to SLIM_ATTR.
    collapseBtn.click();
    await h.frame();
    expect(card.hasAttribute(SLIM_ATTR)).toBe(true);
    expect(card.hasAttribute(PEEK_ATTR)).toBe(false);

    // Peek again and click Always show @carol -> adds handle and clears all paint.
    card.click();
    await h.frame();
    const allowBtn = card.querySelector(`[${ALLOW_ATTR}]`) as HTMLButtonElement;
    allowBtn.click();
    await h.frame();
    expect(h.area.data.allowedHandles).toEqual(["carol"]);
    expect(card.hasAttribute(SLIM_ATTR)).toBe(false);
    expect(card.hasAttribute(PEEK_ATTR)).toBe(false);
  });
});

describe("Presets, JSON Backup & Unified Tamis Pro Trial ($5.99)", () => {
  it("keeps $5.99 price unchanged", () => {
    expect(PRO_PRICE_LABEL).toBe("$5.99");
    expect(unlockLabel()).toBe("Unlock $5.99");
    expect(priceLine()).toBe("$5.99 once · up to 3 devices · no subscription");
  });

  it("saves, updates, switches, and removes presets cleanly without Hide/Focus collision", () => {
    const hideState = parseSettings({ hiddenRegionIds: ["SOUTH_ASIA"], filterMode: "hide", onlyShowPaid: true }, NOW);
    const saved1 = savePreset(hideState, "Daily Hide", NOW);
    expect(saved1.ok).toBe(true);
    if (!saved1.ok) return;

    const withFirst = parseSettings({ ...hideState, presets: saved1.presets, activePresetId: saved1.preset.id }, NOW);
    expect(presetMatchesSettings(saved1.preset, withFirst)).toBe(true);

    const focusState = parseSettings(
      { ...withFirst, hiddenCountryCodes: ["NO"], hiddenRegionIds: [], filterMode: "only", matchLogic: "and" },
      NOW,
    );
    const saved2 = savePreset(focusState, "Local News", NOW + 1000);
    expect(saved2.ok).toBe(true);
    if (!saved2.ok) return;
    expect(saved2.presets).toHaveLength(2);

    // Switching back to Daily Hide restores Hide mode & picks without clobbering Local News.
    const patch = applyPresetPatch(saved1.preset);
    expect(patch.filterMode).toBe("hide");
    expect(patch.hiddenRegionIds).toEqual(["SOUTH_ASIA"]);
    expect(patch.hiddenCountryCodes).toEqual([]);

    // Same-name save updates in place rather than duplicating.
    const updated = savePreset({ ...focusState, presets: saved2.presets }, "local news", NOW + 2000);
    expect(updated.ok && updated.updated).toBe(true);
    if (updated.ok) expect(updated.presets).toHaveLength(2);

    // Removing active preset clears activePresetId.
    const removed = removePreset(saved2.presets, saved2.preset.id, saved2.preset.id);
    expect(removed.presets).toHaveLength(1);
    expect(removed.activePresetId).toBeNull();

    // Enforces MAX_PRESETS.
    let many = parseSettings({ onlyShowPaid: true }, NOW);
    for (let i = 0; i < MAX_PRESETS; i += 1) {
      const r = savePreset(many, `P${i}`, NOW + i);
      if (r.ok) many = { ...many, presets: r.presets };
    }
    expect(savePreset(many, "Overflow", NOW + 999).ok).toBe(false);
  });

  it("exports/imports local JSON backup while strictly excluding license, trial, and cache keys", () => {
    const original = parseSettings(
      {
        hiddenCountryCodes: ["NO"],
        hiddenLanguageCodes: ["en"],
        allowedHandles: ["alice"],
        filterMode: "only",
        exemptFollowing: true,
        enabledSurfaces: ["home", "replies"],
        filterQuotes: false,
        filterReposts: false,
        matchLogic: "and",
        onlyShowPaid: true,
        trialStartedAt: NOW,
      },
      NOW,
    );
    const exported = exportSettingsBackup(original);
    expect(exported.format).toBe(BACKUP_FORMAT);
    expect(exported.version).toBe(BACKUP_VERSION);
    expect("onlyShowPaid" in exported).toBe(false);
    expect("trialStartedAt" in exported).toBe(false);

    // Attempted injection of license fields in backup JSON is ignored.
    const tampered = JSON.stringify({
      ...exported,
      onlyShowPaid: true,
      trialStartedAt: NOW,
      proSessionId: "cs_live_fake",
      userCache: [{ userId: "1" }],
    });
    const parsed = parseSettingsBackup(tampered);
    expect(parsed).not.toBeNull();
    expect(parsed!.hiddenCountryCodes).toEqual(["NO"]);
    expect(parsed!.exemptFollowing).toBe(true);
    expect(parsed!.enabledSurfaces).toEqual(["home", "replies"]);
    expect("onlyShowPaid" in (parsed as Record<string, unknown>)).toBe(false);
    expect("trialStartedAt" in (parsed as Record<string, unknown>)).toBe(false);

    expect(parseSettingsBackup("not json")).toBeNull();
    expect(parseSettingsBackup(JSON.stringify({ format: "other", version: 1 }))).toBeNull();
  });

  it("starts unified 7-day Pro trial from Hide-side Pro features without flipping filterMode to 'only'", async () => {
    document.body.innerHTML = BODY;
    const store = memoryArea({ hiddenCountryCodes: ["IN"], hiddenLanguageCodes: ["en"] });
    const api = {
      storage: { local: store },
      tabs: {
        query: vi.fn(async () => [{ id: 7, url: "https://x.com/home" }]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          count: 10,
          version: "0.5.1",
          preview: {
            followedFiltered: 3,
            quoteFiltered: 2,
            repostFiltered: 1,
            andCount: 4,
            surface: "home",
          },
        })),
        reload: vi.fn(),
        create: vi.fn(),
      },
      permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
      action: {},
      runtime: {},
    };
    activePopup = startPopup({
      api: api as unknown as typeof chrome,
      doc: document,
      now: () => NOW,
      prod: true,
      pollMs: 0,
      firefox: false,
    });
    await activePopup.ready;
    await new Promise((r) => setTimeout(r, 10));

    // Preview-while-locked badges appear immediately.
    expect(document.getElementById("logic-preview")!.textContent).toBe("10 → 4");
    expect(document.getElementById("rules-badge")!.textContent).toContain("3 following");
    expect(document.getElementById("accounts-follow-hint")!.hidden).toBe(false);

    // Click locked "Always show accounts I follow" -> opens Pro card with live preview.
    document.getElementById("exempt-following")!.click();
    expect(document.getElementById("pro-card")!.hidden).toBe(false);
    expect(document.getElementById("pro-preview")!.textContent).toContain("3 accounts you follow");

    // Start 7-day trial -> enables exemptFollowing while staying in Hide mode!
    document.getElementById("pro-trial")!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.data.trialStartedAt).toBe(NOW);
    expect(store.data.exemptFollowing).toBe(true);
    expect(store.data.filterMode).toBeUndefined(); // stayed in Hide!
    expect(document.getElementById("mode-hide")!.getAttribute("aria-checked")).toBe("true");
    expect(document.getElementById("exempt-following")!.getAttribute("aria-checked")).toBe("true");
  });

  it("saves and switches separate Hide and Focus presets and imports JSON backup in the popup", async () => {
    document.body.innerHTML = BODY;
    const store = memoryArea({
      onlyShowPaid: true,
      hiddenRegionIds: ["SOUTH_ASIA"],
      filterMode: "hide",
    });
    const api = {
      storage: { local: store },
      tabs: {
        query: vi.fn(async () => [{ id: 7, url: "https://x.com/home" }]),
        sendMessage: vi.fn(async () => ({ ok: true, count: 5, version: "0.5.1" })),
        reload: vi.fn(),
        create: vi.fn(),
      },
      permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
      action: {},
      runtime: {},
    };
    activePopup = startPopup({
      api: api as unknown as typeof chrome,
      doc: document,
      now: () => NOW,
      prod: true,
      pollMs: 0,
      firefox: false,
    });
    await activePopup.ready;
    await new Promise((r) => setTimeout(r, 10));

    // Save current Hide picks as "Daily Hide".
    document.getElementById("preset-add")!.click();
    (document.getElementById("preset-input") as HTMLInputElement).value = "Daily Hide";
    (document.getElementById("preset-form") as HTMLFormElement).requestSubmit();
    await new Promise((r) => setTimeout(r, 10));
    expect((store.data.presets as Array<{ name: string }>).map((p) => p.name)).toEqual(["Daily Hide"]);

    // Switch to Focus mode + Norway and save "Local News".
    document.getElementById("mode-only")!.click();
    await new Promise((r) => setTimeout(r, 10));
    await store.set({ hiddenCountryCodes: ["NO"], hiddenRegionIds: [] });
    await new Promise((r) => setTimeout(r, 10));
    document.getElementById("preset-add")!.click();
    (document.getElementById("preset-input") as HTMLInputElement).value = "Local News";
    (document.getElementById("preset-form") as HTMLFormElement).requestSubmit();
    await new Promise((r) => setTimeout(r, 10));
    expect((store.data.presets as Array<{ name: string }>).map((p) => p.name)).toEqual(["Daily Hide", "Local News"]);

    // Tap "Daily Hide" pill -> restores Hide mode & SOUTH_ASIA without touching "Local News".
    const presetButtons = [...document.querySelectorAll<HTMLButtonElement>(".preset-chip-btn")];
    presetButtons[0]!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.data.filterMode).toBe("hide");
    expect(store.data.hiddenRegionIds).toEqual(["SOUTH_ASIA"]);
    expect(store.data.hiddenCountryCodes).toEqual([]);

    // Import JSON backup via paste box.
    document.getElementById("backup-import-toggle")!.click();
    const backup = exportSettingsBackup(
      parseSettings({ hiddenCountryCodes: ["JP"], hiddenLanguageCodes: ["ja"], matchLogic: "and", onlyShowPaid: true }, NOW),
    );
    (document.getElementById("backup-paste") as HTMLTextAreaElement).value = JSON.stringify(backup);
    document.getElementById("backup-apply")!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.data.hiddenCountryCodes).toEqual(["JP"]);
    expect(store.data.hiddenLanguageCodes).toEqual(["ja"]);
    expect(store.data.matchLogic).toBe("and");
  });

  it("records Pro trial days for Hide-mode Pro rules while ignoring plain free Hide mode", async () => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const proHide = memoryArea({ filterMode: "hide", exemptFollowing: true, trialStartedAt: NOW - 1000 });
    createFocusRecorder({ storage: proHide, now: () => NOW })(2);
    await flush();
    expect((proHide.data[FOCUS_TRIAL_KEY] as string[]).length).toBe(1);

    const freeHide = memoryArea({ filterMode: "hide", trialStartedAt: NOW - 1000 });
    createFocusRecorder({ storage: freeHide, now: () => NOW })(2);
    await flush();
    expect(freeHide.data[FOCUS_TRIAL_KEY]).toBeUndefined();
  });
});

describe("F3b: Standalone VPN / location-accuracy & bio-vs-X mismatch rules", () => {
  it("matches locationAccurate=false standalone in Hide, Highlight, and Focus (overriding nominal country unless exempt)", async () => {
    document.body.innerHTML = `
      <nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>
      <div data-testid="cellInnerDiv"><article id="a1"><a href="/vpnuser/status/1">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a2"><a href="/cleanuser/status/2">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a3"><a href="/vpnfriend/status/3">x</a></article></div>
    `;
    // Standalone Hide mode: ZERO country/region/language picks!
    const h = await setupController({
      filterInaccurateLocation: true,
      onlyShowPaid: true,
      exemptFollowing: true,
    });
    activeController = h.controller;
    h.post(
      [
        user({ userId: "1", screenName: "vpnuser", basedIn: "United States", locationAccurate: false }),
        user({ userId: "2", screenName: "cleanuser", basedIn: "United States", locationAccurate: true }),
        user({ userId: "3", screenName: "vpnfriend", basedIn: "United States", locationAccurate: false, following: true }),
      ],
      [
        tweet({ tweetId: "1", authorId: "1", lang: "en" }),
        tweet({ tweetId: "2", authorId: "2", lang: "en" }),
        tweet({ tweetId: "3", authorId: "3", lang: "en" }),
      ],
    );
    await h.frame();

    expect(document.getElementById("a1")!.getAttribute(HIDE_ATTR)).toBe(
      "Location flagged as possibly inaccurate (VPN/travel)",
    );
    expect(document.getElementById("a2")!.hasAttribute(HIDE_ATTR)).toBe(false);
    // Followed author is still exempted when exemptFollowing=true.
    expect(document.getElementById("a3")!.hasAttribute(HIDE_ATTR)).toBe(false);

    // Highlight mode shows clear internal note without doubling "(may be inaccurate)".
    await h.area.set({ markOnly: true });
    await h.frame();
    expect(document.getElementById("a1")!.getAttribute("data-xcb-mark")).toBe(
      "Location flagged as possibly inaccurate (VPN/travel)",
    );

    // Focus mode with US ticked still excludes vpnuser into clickable slim row, while keeping cleanuser & vpnfriend.
    await h.area.set({ markOnly: false, filterMode: "only", hiddenCountryCodes: ["US"] });
    await h.frame();
    expect(document.getElementById("a1")!.hasAttribute(SLIM_ATTR)).toBe(true);
    expect(document.getElementById("a1")!.getAttribute(HIDE_ATTR)).toBe(
      "Location flagged as possibly inaccurate (VPN/travel)",
    );
    expect(document.getElementById("a2")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(document.getElementById("a3")!.hasAttribute(HIDE_ATTR)).toBe(false);
  });

  it("matches bio-vs-X mismatch ONLY when both bio and basedIn resolve to distinct canonical ISO countries (never vanity text)", async () => {
    document.body.innerHTML = `
      <nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>
      <div data-testid="cellInnerDiv"><article id="a1"><a href="/mismatch/status/1">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a2"><a href="/same/status/2">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a3"><a href="/vanity/status/3">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a4"><a href="/regiononly/status/4">x</a></article></div>
      <div data-testid="cellInnerDiv"><article id="a5"><a href="/missing/status/5">x</a></article></div>
    `;
    // Standalone with zero country/region/language picks!
    const h = await setupController({
      filterLocationMismatch: true,
      onlyShowPaid: true,
    });
    activeController = h.controller;
    h.post(
      [
        user({ userId: "1", screenName: "mismatch", location: "Austin, TX", basedIn: "India" }),
        user({ userId: "2", screenName: "same", location: "Boston, MA", basedIn: "United States" }),
        user({ userId: "3", screenName: "vanity", location: "Mar-a-Lago", basedIn: "Nigeria" }),
        user({ userId: "4", screenName: "regiononly", location: "London, UK", basedIn: "Europe" }),
        user({ userId: "5", screenName: "missing", location: null, basedIn: "India" }),
      ],
      [
        tweet({ tweetId: "1", authorId: "1", lang: "en" }),
        tweet({ tweetId: "2", authorId: "2", lang: "en" }),
        tweet({ tweetId: "3", authorId: "3", lang: "en" }),
        tweet({ tweetId: "4", authorId: "4", lang: "en" }),
        tweet({ tweetId: "5", authorId: "5", lang: "en" }),
      ],
    );
    await h.frame();

    expect(document.getElementById("a1")!.getAttribute(HIDE_ATTR)).toContain("Bio location differs from Account based in");
    expect(document.getElementById("a2")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(document.getElementById("a3")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(document.getElementById("a4")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(document.getElementById("a5")!.hasAttribute(HIDE_ATTR)).toBe(false);
  });

  it("requests AboutAccountQuery when F3b is active standalone, falls back to false when locked, and reports live preview counts", async () => {
    document.body.innerHTML = `<nav><a data-testid="AppTabBar_Profile_Link" href="/me">Profile</a></nav>`;
    const h = await setupController({
      filterInaccurateLocation: true,
      filterLocationMismatch: true,
      onlyShowPaid: true,
    });
    activeController = h.controller;

    const lookups: string[] = [];
    const channel = new MessageChannel();
    channel.port1.onmessage = (event) => {
      const msg = event.data as { type?: string; screenName?: string };
      if (msg.type === HOOK_LOOKUP && msg.screenName) lookups.push(msg.screenName);
    };
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { source: HOOK_SOURCE, type: HOOK_INSTALLED, token: "t-f3b" },
        origin: window.location.origin,
        source: window,
        ports: [channel.port2],
      }),
    );
    await h.frame();
    channel.port1.postMessage({
      source: HOOK_SOURCE,
      type: "graphql",
      v: HOOK_VERSION,
      users: [
        user({ userId: "30", screenName: "needs_about", location: "Austin, TX" }),
        user({ userId: "31", screenName: "vpn_known", basedIn: "Nigeria", locationAccurate: false }),
        user({ userId: "32", screenName: "mismatch_known", location: "London, UK", basedIn: "India" }),
      ],
      tweets: [
        tweet({ tweetId: "301", authorId: "30", lang: "en" }),
        tweet({ tweetId: "302", authorId: "31", lang: "en" }),
        tweet({ tweetId: "303", authorId: "32", lang: "en" }),
      ],
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div data-testid="cellInnerDiv"><article id="a301"><a href="/needs_about/status/301">x</a></article></div>` +
        `<div data-testid="cellInnerDiv"><article id="a302"><a href="/vpn_known/status/302">x</a></article></div>` +
        `<div data-testid="cellInnerDiv"><article id="a303"><a href="/mismatch_known/status/303">x</a></article></div>`,
    );
    await h.frame();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(lookups).toEqual(["needs_about"]);

    // When unpaid/locked (with a free language pick active), neither F3b rule hides posts,
    // yet preview reports live inaccurateCount and mismatchCount on the tab!
    await h.area.set({ onlyShowPaid: false, hiddenLanguageCodes: ["fr"] });
    await h.frame();
    expect(document.getElementById("a302")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(document.getElementById("a303")!.hasAttribute(HIDE_ATTR)).toBe(false);
    expect(h.ping(true).preview).toMatchObject({
      inaccurateCount: 1,
      mismatchCount: 1,
    });
    channel.port1.close();
  });

  it("round-trips filterInaccurateLocation and filterLocationMismatch in presets and JSON backup", () => {
    const s = parseSettings(
      {
        filterInaccurateLocation: true,
        filterLocationMismatch: true,
        onlyShowPaid: true,
      },
      NOW,
    );
    const saved = savePreset(s, "Signal Guard", NOW);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.preset.filterInaccurateLocation).toBe(true);
    expect(saved.preset.filterLocationMismatch).toBe(true);
    const patch = applyPresetPatch(saved.preset);
    expect(patch.filterInaccurateLocation).toBe(true);
    expect(patch.filterLocationMismatch).toBe(true);

    const json = JSON.stringify(exportSettingsBackup(s));
    const imported = parseSettingsBackup(json);
    expect(imported?.filterInaccurateLocation).toBe(true);
    expect(imported?.filterLocationMismatch).toBe(true);
  });

  it("shows free 1-click Starter Packs in empty state with 1-click Undo, hides when F3b is active, and shows live F3b locked previews", async () => {
    document.body.innerHTML = BODY;
    const store = memoryArea({});
    const api = {
      i18n: { getUILanguage: () => "de-DE" },
      storage: { local: store },
      tabs: {
        query: vi.fn(async () => [{ id: 7, url: "https://x.com/home" }]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          count: 5,
          version: "0.6.0",
          preview: {
            followedFiltered: 0,
            quoteFiltered: 0,
            repostFiltered: 0,
            inaccurateCount: 2,
            mismatchCount: 3,
            andCount: null,
            surface: "home",
          },
        })),
        reload: vi.fn(),
        create: vi.fn(),
      },
      permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
      action: {},
      runtime: {},
    };
    activePopup = startPopup({
      api: api as unknown as typeof chrome,
      doc: document,
      now: () => NOW,
      prod: true,
      pollMs: 0,
      firefox: false,
    });
    await activePopup.ready;
    await new Promise((r) => setTimeout(r, 10));

    // Empty state: Starter Packs visible, zero paywall, detects German UI language.
    expect(document.getElementById("starter-card")!.hidden).toBe(false);
    expect(document.getElementById("starter-lang")!.textContent).toBe("Keep only German");
    expect(document.getElementById("pro-card")!.hidden).toBe(true);

    // Locked F3b preview badges show exact tab counts.
    expect(document.getElementById("inaccurate-preview")!.textContent).toBe("2 on this tab");
    expect(document.getElementById("mismatch-preview")!.textContent).toBe("3 on this tab");
    expect(document.getElementById("rules-badge")!.textContent).toContain("5 flagged");

    // 1-click "Keep only German" (100% FREE Hide mode) hides other major languages & shows Undo.
    document.getElementById("starter-lang")!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(document.getElementById("pro-card")!.hidden).toBe(true);
    expect(store.data.filterMode).toBe("hide");
    expect(store.data.markOnly).toBe(false);
    expect(store.data.hiddenLanguageCodes as string[]).toContain("en");
    expect(store.data.hiddenLanguageCodes as string[]).not.toContain("de");
    expect(document.getElementById("starter-card")!.hidden).toBe(true);
    expect(document.getElementById("starter-undo")!.hidden).toBe(false);

    // 1-click Undo restores clean empty state.
    document.getElementById("starter-undo-btn")!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.data.hiddenLanguageCodes).toEqual([]);
    expect(document.getElementById("starter-card")!.hidden).toBe(false);
    expect(document.getElementById("starter-undo")!.hidden).toBe(true);

    // 1-click "Preview with Highlight" (100% FREE Highlight mode) marks global regions.
    document.getElementById("starter-highlight")!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.data.markOnly).toBe(true);
    expect(store.data.hiddenRegionIds).toEqual(["EUROPE", "NORTH_AMERICA", "ASIA"]);
    expect(document.getElementById("pro-card")!.hidden).toBe(true);
    document.getElementById("starter-undo-btn")!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.data.markOnly).toBe(false);
    expect(store.data.hiddenRegionIds).toEqual([]);

    // Clicking locked F3b mismatch switch opens Pro card with exact live mismatch preview;
    // starting 7-day trial activates mismatch standalone in Hide mode and hides Starter Packs!
    document.getElementById("filter-mismatch")!.click();
    expect(document.getElementById("pro-card")!.hidden).toBe(false);
    expect(document.getElementById("pro-preview")!.textContent).toContain("3 posts on this tab");
    document.getElementById("pro-trial")!.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(store.data.filterLocationMismatch).toBe(true);
    expect(store.data.filterMode).toBe("hide");
    expect(document.getElementById("starter-card")!.hidden).toBe(true);
    expect(document.getElementById("status")!.textContent).toBe("Hiding bio vs X mismatches");
    expect(document.getElementById("status-count")!.textContent).toBe("5 on this tab");
  });
});
