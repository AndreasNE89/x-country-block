import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFocusRecorder, setUninstallSurvey } from "../src/background/rate-card.ts";
import { ContentController, type ContentDeps } from "../src/content/controller.ts";
import { installHook } from "../src/hook/inject.ts";
import { SESSION_HELP_TEXT, showSessionId } from "../src/paid-page.ts";
import { proView, STUCK_TEXT, trialEndedText } from "../src/popup/pro.ts";
import { foldSearch } from "../src/popup/search.ts";
import { buildCountryIndex, defaultCountryIndex } from "../src/shared/countries.ts";
import { feedbackUrl, uninstallUrl } from "../src/shared/feedback.ts";
import {
  clearAllPaint,
  findNotificationRows,
  MARK_CSS,
  notificationActors,
  paintCard,
  screenNameFromElement,
  tweetIdFromArticle,
  visibleTranslatedFrom,
} from "../src/shared/hide-dom.ts";
import { ONLY_SHOW_TRIAL_MS } from "../src/shared/license.ts";
import { tweetDecision } from "../src/shared/match.ts";
import { FOCUS_TRIAL_KEY } from "../src/shared/rate-card.ts";
import { parseSettings } from "../src/shared/settings.ts";
import { HOOK_INSTALLED, HOOK_SOURCE, HOOK_VERSION } from "../src/shared/types.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("XC-4: Firefox feedback and uninstall URLs omit v and lang", () => {
  it("strips v and lang when passed null", () => {
    expect(uninstallUrl(null, null)).toBe("https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/bye?ext=tamis");
    expect(feedbackUrl(null, null)).toBe("https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/feedback?ext=tamis");
    const setUninstallURL = vi.fn(async () => undefined);
    setUninstallSurvey({ getManifest: () => ({ version: "0.4.0" }), setUninstallURL }, "nb-NO", true);
    expect(setUninstallURL).toHaveBeenCalledWith(
      "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/bye?ext=tamis",
    );
  });
});

describe("TAM-H1: background permissions.onAdded verifies pending Firefox consent session", () => {
  it("verifies stored proSessionId when financialAndPaymentInfo permission is added", async () => {
    const addedListeners: ((p: { data_collection?: string[] }) => void)[] = [];
    const data: Record<string, unknown> = {
      proSessionId: "cs_test_firefox_consent",
      proVerify: "consent",
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "paid" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("__XCB_FIREFOX__", true);
    vi.stubGlobal("chrome", {
      action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn(), setBadgeTextColor: vi.fn() },
      runtime: { onMessage: { addListener: vi.fn() }, onInstalled: { addListener: vi.fn() }, getManifest: () => ({ version: "0.4.0" }) },
      permissions: {
        contains: vi.fn(async () => true),
        onAdded: { addListener: (fn: (p: { data_collection?: string[] }) => void) => addedListeners.push(fn) },
      },
      storage: {
        local: {
          get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]))),
          set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(data, items)),
          remove: vi.fn(async (keys: string[]) => {
            for (const k of keys) delete data[k];
          }),
        },
      },
    });
    vi.resetModules();
    await import("../src/background/main.ts");
    expect(addedListeners).toHaveLength(1);
    addedListeners[0]!({ data_collection: ["financialAndPaymentInfo"] });
    await new Promise((r) => setTimeout(r, 30));
    expect(data.onlyShowPaid).toBe(true);
    expect(data.proVerify).toBeUndefined();
  });
});

describe("TAM-H2: focal post id and handle ignore quoted media links", () => {
  it("picks the outer permalink with <time> instead of a quoted media link", () => {
    document.body.innerHTML = `
      <article id="focal">
        <div role="link">
          <a href="/bob/status/2222/photo/1">photo</a>
          <a href="/bob">Bob</a>
        </div>
        <div class="footer">
          <a href="/alice/status/1111"><time datetime="2026-12-01T12:00:00Z">2h</time></a>
        </div>
      </article>
    `;
    const article = document.getElementById("focal")!;
    expect(tweetIdFromArticle(article)).toBe("1111");
    expect(screenNameFromElement(article)).toBe("alice");
  });
});

describe("TAM-M1: Focus mode trial recap & Day 1 recording", () => {
  it("keeps the Focus trial recap visible alongside switch-to-Hide when stuck in Only mode", () => {
    const stuck = proView(parseSettings({ trialStartedAt: NOW - 8 * DAY, filterMode: "only" }, NOW), true, NOW, 3);
    expect(stuck.card?.notice).toContain(trialEndedText(3));
    expect(stuck.card?.notice).toContain(STUCK_TEXT);
  });

  it("does not latch lastDay while filterMode is hide, so Day 1 Focus usage still records", async () => {
    const data: Record<string, unknown> = { filterMode: "hide", trialStartedAt: NOW - 1000 };
    const storage = {
      get: vi.fn(async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]]))),
      set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(data, items)),
    };
    const recordFocus = createFocusRecorder({ storage, now: () => NOW });
    recordFocus(2);
    await new Promise((r) => setTimeout(r, 10));
    expect(data[FOCUS_TRIAL_KEY]).toBeUndefined();

    data.filterMode = "only";
    recordFocus(2);
    await new Promise((r) => setTimeout(r, 10));
    expect(Array.isArray(data[FOCUS_TRIAL_KEY])).toBe(true);
    expect((data[FOCUS_TRIAL_KEY] as string[]).length).toBe(1);
  });
});

describe("TAM-M2: foldSearch preserves Japanese voicing marks", () => {
  it("distinguishes バ, パ, and ハ while still folding Latin diacritics", () => {
    expect(foldSearch("バタ")).toBe("バタ");
    expect(foldSearch("パタ")).toBe("パタ");
    expect(foldSearch("ハタ")).toBe("ハタ");
    expect(foldSearch("バタ")).not.toBe(foldSearch("ハタ"));
    expect(foldSearch("Côte d'Ivoire")).toBe("cote d ivoire");
  });
});

describe("TAM-M3: paid page localizes existing #paid-session help and privacy CSS drops -12px", () => {
  it("updates pre-existing #paid-session paragraph and avoids negative margin", () => {
    document.body.innerHTML = `<p id="paid-note" hidden></p><div id="paid-session" hidden><p>Static English</p><code id="paid-session-id"></code></div>`;
    showSessionId(document, "cs_live_123");
    expect(document.querySelector("#paid-session p")?.textContent).toBe(SESSION_HELP_TEXT);
    const privacyHtml = readFileSync(join(ROOT, "docs/privacy.html"), "utf8");
    expect(privacyHtml).not.toContain("margin: -12px");
    const buildMd = readFileSync(join(ROOT, "BUILD.md"), "utf8");
    expect(buildMd).toContain("21 files");
  });
});

describe("TAM-M4: localized country exonyms and visibleTranslatedFrom precision", () => {
  it("resolves localized Japanese country names via buildCountryIndex('ja')", () => {
    const jaIndex = buildCountryIndex("ja");
    expect(jaIndex.names.get("アメリカ合衆国")).toBe("US");
    expect(jaIndex.names.get("日本")).toBe("JP");
  });

  it("reads multi-word language and ignores tweet prose", () => {
    document.body.innerHTML = `
      <article id="card">
        <div data-testid="tweetText"><span>Translated from Japanese in my own post</span></div>
        <button>Translated from Simplified Chinese</button>
      </article>
    `;
    expect(visibleTranslatedFrom(document.getElementById("card")!)).toBe("Simplified Chinese");
  });
});

describe("TAM-M5: virtualizer notification rows, UserCell borders, and clickable peek slim rows", () => {
  it("targets inner wrapper div of plain cellInnerDiv, collapses UserCell borders, and keeps slim rows clickable for Click-to-Peek", () => {
    document.body.innerHTML = `
      <div data-testid="cellInnerDiv" id="outer"><div id="inner"><a href="/alice/status/55">liked</a></div></div>
      <div data-testid="cellInnerDiv" id="userWrap"><div data-testid="UserCell" id="user"></div></div>
    `;
    expect(findNotificationRows(document).map((r) => r.id)).toEqual(["inner"]);
    const inner = document.getElementById("inner")!;
    paintCard(inner, { kind: "slim", reason: "Hidden" }, "n:55");
    // Slim rows stay clickable (no inert, no pointer-events:none) while hiding inner children via display:none.
    expect(inner.hasAttribute("inert")).toBe(false);
    expect(MARK_CSS).not.toContain("pointer-events:none");
    expect(MARK_CSS).toContain("[data-xcb-slim]>*{display:none!important}");
    clearAllPaint(document);
    expect(inner.hasAttribute("inert")).toBe(false);
    expect(MARK_CSS).toContain(`[data-testid="cellInnerDiv"]:has([data-xcb-hide]:not([data-xcb-slim]))>div`);
  });
});

describe("TAM-M6: MessageChannel hook bridge ignores forged kill-switch & spoofed window batches", () => {
  it("ignores page window.postMessage hook-installed when MessageChannel is active and locks ContentController to port", async () => {
    const postMessages: { data: unknown; ports?: readonly MessagePort[] }[] = [];
    const pageListeners: ((e: MessageEvent) => void)[] = [];
    const win = {
      fetch: async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({
            data: { user: { result: { __typename: "User", rest_id: "42", legacy: { screen_name: "real", location: "Oslo" } } } },
          }),
          { headers: { "content-type": "application/json" } },
        ),
      XMLHttpRequest: class {
        open() {}
        send() {}
      } as unknown as typeof XMLHttpRequest,
      MessageChannel,
      postMessage: (data: unknown, origin: string, transfer?: Transferable[]) => {
        const ports = (transfer as MessagePort[] | undefined) ?? [];
        postMessages.push({ data, ports });
        const evt = { data, origin, source: win, ports } as unknown as MessageEvent;
        setTimeout(() => {
          for (const l of pageListeners) l(evt);
        }, 0);
      },
      location: { origin: "https://x.com" },
      addEventListener: (_t: string, cb: (e: MessageEvent) => void) => pageListeners.push(cb),
      removeEventListener: vi.fn(),
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };

    const controller = new ContentController({
      win: win as unknown as Window,
      doc: document,
      area: null,
      runtime: {
        id: "tamis-test",
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        getManifest: () => ({ version: "0.4.0" }),
      } as unknown as ContentDeps["runtime"],
      incognito: true,
    });
    await controller.start();
    installHook(win);
    await new Promise((r) => setTimeout(r, 20));

    // Malicious page script tries both a 1-line kill switch AND a poisoned GraphQL batch over window.postMessage.
    win.postMessage({ source: HOOK_SOURCE, type: HOOK_INSTALLED, token: "evil" }, "https://x.com");
    win.postMessage(
      {
        source: HOOK_SOURCE,
        type: "graphql",
        v: HOOK_VERSION,
        users: [{ userId: "999", screenName: "spoofed", location: "India", basedIn: null, connectedVia: null, lang: null }],
        tweets: [],
      },
      "https://x.com",
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(controller.userCache.get("999")).toBeUndefined();

    // Real fetch from page still flows exclusively through the private MessagePort.
    await win.fetch("https://x.com/i/api/graphql/abc/UserByScreenName");
    await new Promise((r) => setTimeout(r, 30));
    expect(controller.userCache.get("42")?.screenName).toBe("real");
    controller.stop();
  });
});

describe("TAM-M7: matcher and notification actor precision", () => {
  const index = defaultCountryIndex();

  it("strips (@france) and IG:@india cleanly", () => {
    const res1 = tweetDecision(
      { tweetId: "1", lang: "en", authorId: "u1", place: null, quoted: null, retweeted: null },
      { userId: "u1", screenName: "a", location: "(@france)", basedIn: null, connectedVia: null, lang: null },
      parseSettings({ hiddenCountryCodes: ["FR"] }, NOW),
      index,
    );
    expect(res1.hit).toBeNull();

    const res2 = tweetDecision(
      { tweetId: "2", lang: "en", authorId: "u2", place: null, quoted: null, retweeted: null },
      { userId: "u2", screenName: "b", location: "IG:@india", basedIn: null, connectedVia: null, lang: null },
      parseSettings({ hiddenCountryCodes: ["IN"] }, NOW),
      index,
    );
    expect(res2.hit).toBeNull();
  });

  it("treats abd/eua as uppercase acronyms only, never matching Abd or ʻEua", () => {
    const settingsUs = parseSettings({ hiddenCountryCodes: ["US"] }, NOW);
    expect(
      tweetDecision(
        { tweetId: "3", lang: "ar", authorId: "u3", place: null, quoted: null, retweeted: null },
        { userId: "u3", screenName: "c", location: "Abdullah / Abd", basedIn: null, connectedVia: null, lang: null },
        settingsUs,
        index,
      ).hit,
    ).toBeNull();
    expect(
      tweetDecision(
        { tweetId: "4", lang: "to", authorId: "u4", place: null, quoted: null, retweeted: null },
        { userId: "u4", screenName: "d", location: "ʻEua, Tonga", basedIn: null, connectedVia: null, lang: null },
        settingsUs,
        index,
      ).hit,
    ).toBeNull();
    expect(
      tweetDecision(
        { tweetId: "5", lang: "tr", authorId: "u5", place: null, quoted: null, retweeted: null },
        { userId: "u5", screenName: "e", location: "ABD", basedIn: null, connectedVia: null, lang: null },
        settingsUs,
        index,
      ).hit,
    ).toContain("United States");
  });

  it("does not let author.lang override decided tweet.lang in Focus mode", () => {
    const onlyEnglish = parseSettings({ hiddenLanguageCodes: ["en"], filterMode: "only", onlyShowPaid: true }, NOW);
    const decision = tweetDecision(
      { tweetId: "6", lang: "ja", authorId: "u6", place: null, quoted: null, retweeted: null },
      { userId: "u6", screenName: "f", location: null, basedIn: null, connectedVia: null, lang: "en" },
      onlyEnglish,
      index,
    );
    expect(decision.hit).toBeNull();
  });

  it("excludes embedded quoted post authors from notificationActors", () => {
    document.body.innerHTML = `
      <div data-testid="notification" id="notif">
        <a href="/spammer">spammer</a> replied
        <div role="link"><a href="/allowedAuthor">Author</a></div>
      </div>
    `;
    expect(notificationActors(document.getElementById("notif")!, "me")).toEqual([
      { userId: null, handle: "spammer" },
    ]);
  });
});
