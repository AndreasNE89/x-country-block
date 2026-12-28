import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentController, type ContentDeps } from "../src/content/controller.ts";
import { AboutLookupQueue, discoverQueryIdFromChunks } from "../src/hook/about-lookup.ts";
import { installHook } from "../src/hook/inject.ts";
import { HIDE_ATTR } from "../src/shared/hide-dom.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  document.body.innerHTML = "";
});

describe("AboutLookupQueue rate limiting, auth capture, and backoff", () => {
  it("discovers AboutAccountQuery queryId from webpackChunk_twitter_responsive_web without executing modules", () => {
    const executed = vi.fn();
    const fakeModule = () => {
      executed();
      return { queryId: "LIVE_HASH_1234567890ab", operationName: "AboutAccountQuery", operationType: "query" };
    };
    const chunks = [[[1], { 123: fakeModule }]];
    expect(discoverQueryIdFromChunks({ webpackChunk_twitter_responsive_web: chunks })).toBe("LIVE_HASH_1234567890ab");
    expect(executed).not.toHaveBeenCalled();
  });

  it("holds queued lookups until live authorization header is captured, then fetches sequentially and deduplicates", async () => {
    let now = 1_700_000_000_000;
    const fetched: { url: string; auth: string | null; csrf: string | null }[] = [];
    const delivered: { payload: unknown; url: string }[] = [];
    const rawFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      fetched.push({
        url: String(input),
        auth: headers.get("authorization"),
        csrf: headers.get("x-csrf-token"),
      });
      return new Response(
        JSON.stringify({
          data: {
            user_result_by_screen_name: {
              result: {
                __typename: "User",
                rest_id: "700",
                about_profile: { account_based_in: "India", location_accurate: false },
              },
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json", "x-rate-limit-remaining": "45" } },
      );
    });

    const queue = new AboutLookupQueue({
      rawFetch,
      origin: "https://x.com",
      now: () => now,
      minIntervalMs: 5,
      getCookie: () => "ct0=csrf_from_cookie; other=1",
      isVisible: () => true,
      onPayload: (payload, url) => delivered.push({ payload, url }),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    });

    queue.enqueue("alice_in");
    queue.enqueue("alice_in"); // duplicate must be ignored
    await new Promise((r) => setTimeout(r, 25));
    // Must not call X before authorization header is captured from X's own GraphQL request.
    expect(fetched).toHaveLength(0);

    queue.captureRequest(
      "https://x.com/i/api/graphql/xyz/HomeTimeline",
      new Headers({ authorization: "Bearer LIVE_TOKEN" }),
    );
    await new Promise((r) => setTimeout(r, 35));

    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.url).toContain("/AboutAccountQuery?variables=");
    expect(fetched[0]!.url).toContain("alice_in");
    expect(fetched[0]!.auth).toBe("Bearer LIVE_TOKEN");
    expect(fetched[0]!.csrf).toBe("csrf_from_cookie");
    expect(delivered).toHaveLength(1);

    // Re-enqueuing same handle in same session must not re-fetch.
    queue.enqueue("ALICE_IN");
    await new Promise((r) => setTimeout(r, 25));
    expect(fetched).toHaveLength(1);
    queue.stop();
  });

  it("rotates queryId on HTTP 404 and backs off immediately on HTTP 429 using x-rate-limit-reset", async () => {
    let now = 1_700_000_000_000;
    const calls: string[] = [];
    const rawFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (calls.length === 1) {
        return new Response("not found", { status: 404 });
      }
      if (calls.length === 2) {
        return new Response("rate limited", {
          status: 429,
          headers: { "x-rate-limit-reset": String(Math.floor((now + 60_000) / 1000)) },
        });
      }
      return new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const scheduledDelays: number[] = [];
    const queue = new AboutLookupQueue({
      rawFetch,
      origin: "https://x.com",
      now: () => now,
      minIntervalMs: 5,
      initialQueryIds: ["OLD_HASH_000000000000", "GOOD_HASH_111111111111"],
      getCookie: () => "ct0=abc",
      isVisible: () => true,
      onPayload: () => undefined,
      setTimer: (fn, ms) => {
        scheduledDelays.push(ms);
        if (ms > 1000) return setTimeout(() => undefined, 60_000);
        return setTimeout(() => {
          now += ms;
          fn();
        }, ms);
      },
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    });
    queue.captureRequest("https://x.com/i/api/graphql/xyz/HomeTimeline", new Headers({ authorization: "Bearer T" }));
    queue.enqueue("user1");
    queue.enqueue("user2");
    await new Promise((r) => setTimeout(r, 50));

    // Call 1 hit OLD_HASH -> 404 -> rotated to GOOD_HASH -> 429 -> paused until reset!
    expect(calls[0]).toContain("OLD_HASH_000000000000");
    expect(calls[1]).toContain("GOOD_HASH_111111111111");
    expect(calls).toHaveLength(2);
    expect(queue.pausedUntil).toBeGreaterThanOrEqual(now + 59_000);
    expect(scheduledDelays.some((d) => d >= 59_000)).toBe(true);
    queue.stop();
  });

  it("pauses when x-rate-limit-remaining <= 2 and never runs while tab is hidden", async () => {
    const now = 1_700_000_000_000;
    let visible = false;
    const rawFetch = vi.fn(async () =>
      new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-rate-limit-remaining": "2",
          "x-rate-limit-reset": String(Math.floor((now + 120_000) / 1000)),
        },
      }),
    );

    const queue = new AboutLookupQueue({
      rawFetch,
      origin: "https://x.com",
      now: () => now,
      minIntervalMs: 5,
      getCookie: () => "ct0=abc",
      isVisible: () => visible,
      onPayload: () => undefined,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    });
    queue.captureRequest("https://x.com/i/api/graphql/xyz/HomeTimeline", new Headers({ authorization: "Bearer T" }));
    queue.enqueue("u1");
    queue.enqueue("u2");
    await new Promise((r) => setTimeout(r, 30));
    expect(rawFetch).toHaveBeenCalledTimes(0);

    visible = true;
    queue.kick();
    await new Promise((r) => setTimeout(r, 35));
    // u1 fetched, saw remaining=2, so u2 must NOT run yet.
    expect(rawFetch).toHaveBeenCalledTimes(1);
    expect(queue.pausedUntil).toBeGreaterThanOrEqual(now + 120_000);
    queue.stop();
  });
});

describe("End-to-end: ContentController requests AboutAccountQuery and hides blank-bio blocked-country tweet", () => {
  it("looks up Account based in (with location_accurate: false) for blank-bio author on HomeTimeline and hides tweet", async () => {
    document.body.innerHTML = `
      <a data-testid="AppTabBar_Profile_Link" href="/me_viewer">Profile</a>
      <article data-testid="tweet" id="t1">
        <a href="/stealth_in/status/55555"><time>1m</time></a>
        <div data-testid="tweetText">English post with blank bio</div>
      </article>
    `;

    const pageListeners: ((e: MessageEvent) => void)[] = [];
    const aboutCalls: string[] = [];
    const win = {
      fetch: async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input);
        if (url.includes("AboutAccountQuery")) {
          aboutCalls.push(url);
          return new Response(
            JSON.stringify({
              data: {
                user_result_by_screen_name: {
                  result: {
                    __typename: "User",
                    rest_id: "9001",
                    about_profile: { account_based_in: "India", location_accurate: false },
                  },
                },
              },
            }),
            { status: 200, headers: { "content-type": "application/json", "x-rate-limit-remaining": "40" } },
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              home: {
                entries: [
                  {
                    __typename: "Tweet",
                    rest_id: "55555",
                    legacy: { lang: "en", user_id_str: "9001" },
                    core: {
                      user_results: {
                        result: {
                          __typename: "User",
                          rest_id: "9001",
                          core: { screen_name: "stealth_in" },
                          location: { location: "" },
                          legacy: {},
                        },
                      },
                    },
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
      XMLHttpRequest: class {
        open() {}
        send() {}
        setRequestHeader() {}
      } as unknown as typeof XMLHttpRequest,
      MessageChannel,
      document: { cookie: "ct0=live_csrf_123", visibilityState: "visible" },
      postMessage: (data: unknown, origin: string, transfer?: Transferable[]) => {
        const ports = (transfer as MessagePort[] | undefined) ?? [];
        const evt = { data, origin, source: win, ports } as unknown as MessageEvent;
        setTimeout(() => {
          for (const l of [...pageListeners]) l(evt);
        }, 0);
      },
      location: { origin: "https://x.com", pathname: "/home" },
      addEventListener: (_t: string, cb: (e: MessageEvent) => void) => pageListeners.push(cb),
      removeEventListener: (_t: string, cb: (e: MessageEvent) => void) => {
        const idx = pageListeners.indexOf(cb);
        if (idx >= 0) pageListeners.splice(idx, 1);
      },
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };

    installHook(win, { aboutMinIntervalMs: 5 });
    const areaData: Record<string, unknown> = { enabled: true, hiddenCountryCodes: ["IN"] };
    const area = {
      get: vi.fn(async () => ({ ...areaData })),
      set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(areaData, items)),
      remove: vi.fn(async () => undefined),
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    };
    const controller = new ContentController({
      win: win as unknown as Window,
      doc: document,
      area: area as unknown as typeof chrome.storage.local,
      runtime: {
        id: "tamis-test",
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        getManifest: () => ({ version: "0.5.1" }),
      } as unknown as ContentDeps["runtime"],
      incognito: false,
    });
    await controller.start();

    // Simulate X loading HomeTimeline with authorization header (no about_profile in HomeTimeline!).
    await win.fetch("https://x.com/i/api/graphql/homeHash/HomeTimeline", {
      headers: { authorization: "Bearer AAAAA", "x-csrf-token": "live_csrf_123" },
    });
    await new Promise((r) => setTimeout(r, 120));

    expect(aboutCalls).toHaveLength(1);
    expect(aboutCalls[0]).toContain("stealth_in");
    expect(document.getElementById("t1")?.getAttribute(HIDE_ATTR)).toContain("India");
    expect(document.getElementById("t1")?.getAttribute(HIDE_ATTR)).toContain("may be inaccurate");
    expect(controller.userCache.peek("9001")).toMatchObject({
      screenName: "stealth_in",
      basedIn: "India",
      locationAccurate: false,
    });
    controller.stop();
  });

  it("never queries AboutAccountQuery when only language picks are active, or for viewer/allowed/already-cached handles", async () => {
    document.body.innerHTML = `
      <a data-testid="AppTabBar_Profile_Link" href="/me_viewer">Profile</a>
      <article data-testid="tweet" id="t1"><a href="/me_viewer/status/1"><time>1m</time></a></article>
      <article data-testid="tweet" id="t2"><a href="/friend/status/2"><time>1m</time></a></article>
      <article data-testid="tweet" id="t3"><a href="/cached_user/status/3"><time>1m</time></a></article>
      <article data-testid="tweet" id="t4"><a href="/other_user/status/4"><time>1m</time></a></article>
    `;

    const pageListeners: ((e: MessageEvent) => void)[] = [];
    const aboutCalls: string[] = [];
    const win = {
      fetch: async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input);
        if (url.includes("AboutAccountQuery")) aboutCalls.push(url);
        return new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      XMLHttpRequest: class {
        open() {}
        send() {}
        setRequestHeader() {}
      } as unknown as typeof XMLHttpRequest,
      MessageChannel,
      document: { cookie: "ct0=csrf", visibilityState: "visible" },
      postMessage: (data: unknown, origin: string, transfer?: Transferable[]) => {
        const ports = (transfer as MessagePort[] | undefined) ?? [];
        const evt = { data, origin, source: win, ports } as unknown as MessageEvent;
        setTimeout(() => {
          for (const l of [...pageListeners]) l(evt);
        }, 0);
      },
      location: { origin: "https://x.com", pathname: "/home" },
      addEventListener: (_t: string, cb: (e: MessageEvent) => void) => pageListeners.push(cb),
      removeEventListener: (_t: string, cb: (e: MessageEvent) => void) => {
        const idx = pageListeners.indexOf(cb);
        if (idx >= 0) pageListeners.splice(idx, 1);
      },
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };

    installHook(win, { aboutMinIntervalMs: 5 });
    // Language-only picks: must trigger ZERO AboutAccountQuery calls!
    const areaData: Record<string, unknown> = {
      enabled: true,
      hiddenLanguageCodes: ["ja"],
      allowedHandles: ["friend"],
      userCache: [
        {
          userId: "300",
          screenName: "cached_user",
          location: null,
          basedIn: "Norway",
          connectedVia: null,
          lang: null,
          seenAt: Date.now(),
        },
      ],
    };
    const listeners: Array<(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void> = [];
    const area = {
      get: vi.fn(async () => ({ ...areaData })),
      set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(areaData, items)),
      remove: vi.fn(async () => undefined),
      onChanged: {
        addListener: (fn: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void) =>
          listeners.push(fn),
        removeListener: vi.fn(),
      },
    };
    const controller = new ContentController({
      win: win as unknown as Window,
      doc: document,
      area: area as unknown as typeof chrome.storage.local,
      runtime: {
        id: "tamis-test",
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        getManifest: () => ({ version: "0.5.1" }),
      } as unknown as ContentDeps["runtime"],
      incognito: false,
    });
    await controller.start();
    await win.fetch("https://x.com/i/api/graphql/h/HomeTimeline", {
      headers: { authorization: "Bearer T", "x-csrf-token": "csrf" },
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(aboutCalls).toHaveLength(0);

    // Now enable a country pick: ONLY other_user should be queried (skipping viewer, friend, cached_user)!
    areaData.hiddenCountryCodes = ["IN"];
    for (const l of listeners) l({ hiddenCountryCodes: { oldValue: [], newValue: ["IN"] } });
    await new Promise((r) => setTimeout(r, 80));
    expect(aboutCalls).toHaveLength(1);
    expect(aboutCalls[0]).toContain("other_user");
    controller.stop();
  });
});
