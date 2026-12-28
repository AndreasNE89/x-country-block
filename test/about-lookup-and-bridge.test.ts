import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentController, type ContentDeps } from "../src/content/controller.ts";
import { installHook } from "../src/hook/inject.ts";
import { UserCache } from "../src/shared/cache.ts";
import { aboutSheetSignals, findTweetArticles, HIDE_ATTR } from "../src/shared/hide-dom.ts";
import { parseGraphQL } from "../src/shared/parse-graphql.ts";
import { HOOK_INSTALLED, HOOK_SOURCE, HOOK_VERSION } from "../src/shared/types.ts";

const NOW = 1_700_000_000_000;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  document.body.innerHTML = "";
});

describe("MessageChannel startup race & buffering", () => {
  it("delivers early and subsequent GraphQL batches even when hook.js runs before content.js starts", async () => {
    const pageListeners: ((e: MessageEvent) => void)[] = [];
    let callNum = 0;
    const win = {
      fetch: async (_input: RequestInfo | URL, _init?: RequestInit) => {
        callNum += 1;
        const userId = callNum === 1 ? "101" : "102";
        const screenName = callNum === 1 ? "early_user" : "later_user";
        return new Response(
          JSON.stringify({
            data: {
              user: {
                result: {
                  __typename: "User",
                  rest_id: userId,
                  legacy: { screen_name: screenName, location: "Mumbai, India" },
                },
              },
            },
          }),
          { headers: { "content-type": "application/json" } },
        );
      },
      XMLHttpRequest: class {
        open() {}
        send() {}
      } as unknown as typeof XMLHttpRequest,
      MessageChannel,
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

    // Real manifest order: hook.js (MAIN) runs FIRST, before content.js registers any listener!
    installHook(win);
    // Allow hook.js's initial HOOK_INSTALLED postMessage to dispatch into an empty listener list.
    await new Promise((r) => setTimeout(r, 20));
    // Also simulate an early GraphQL fetch completing before content.js finishes booting.
    await win.fetch("https://x.com/i/api/graphql/abc/HomeTimeline");
    await new Promise((r) => setTimeout(r, 20));

    // NOW content.js starts!
    const controller = new ContentController({
      win: win as unknown as Window,
      doc: document,
      area: null,
      runtime: {
        id: "tamis-test",
        onMessage: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        getManifest: () => ({ version: "0.5.1" }),
      } as unknown as ContentDeps["runtime"],
      incognito: true,
    });
    await controller.start();
    await new Promise((r) => setTimeout(r, 40));

    // Buffered early user must have been delivered over the re-established MessagePort!
    expect(controller.userCache.get("101")?.screenName).toBe("early_user");

    // Subsequent fetches must also flow over the private port.
    await win.fetch("https://x.com/i/api/graphql/abc/HomeTimeline");
    await new Promise((r) => setTimeout(r, 40));
    expect(controller.userCache.get("102")?.screenName).toBe("later_user");

    // Spoofed page window.postMessage batches must still be rejected.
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

    controller.stop();
  });
});

describe("AboutAccountQuery & GraphQL parser hardening", () => {
  it("decodes base64 node id with space before colon (User :50393960)", () => {
    const payload = {
      data: {
        user_result_by_screen_name: {
          result: {
            __typename: "User",
            id: btoa("User :50393960"),
            about_profile: {
              account_based_in: "India",
              location_accurate: false,
              source: "India Android App",
            },
          },
        },
      },
    };
    const parsed = parseGraphQL(
      payload,
      "https://x.com/i/api/graphql/XRqGa7EeokUU5kppkh13EA/AboutAccountQuery?variables=%7B%22screenName%22%3A%22alice_in%22%7D",
    );
    expect(parsed.users).toHaveLength(1);
    expect(parsed.users[0]).toMatchObject({
      userId: "50393960",
      screenName: "alice_in",
      basedIn: "India",
      connectedVia: "India Android App",
      locationAccurate: false,
    });
  });

  it("extracts AboutAccountQuery user via URL screenName even when rest_id and id are omitted", () => {
    const payload = {
      data: {
        user_result_by_screen_name: {
          result: {
            __typename: "User",
            about_profile: {
              account_based_in: "India",
              location_accurate: false,
            },
          },
        },
      },
    };
    const parsed = parseGraphQL(
      payload,
      "https://x.com/i/api/graphql/XRqGa7EeokUU5kppkh13EA/AboutAccountQuery?variables=%7B%22screenName%22%3A%22no_id_user%22%7D",
    );
    expect(parsed.users).toHaveLength(1);
    expect(parsed.users[0]).toMatchObject({
      userId: "@no_id_user",
      screenName: "no_id_user",
      basedIn: "India",
      locationAccurate: false,
    });
  });

  it("maps about_profile.created_country ISO2 code when account_based_in is missing", () => {
    const payload = {
      data: {
        user_result_by_screen_name: {
          result: {
            __typename: "User",
            rest_id: "777",
            about_profile: {
              created_country: "IN",
              location_accurate: false,
            },
          },
        },
      },
    };
    const parsed = parseGraphQL(payload);
    expect(parsed.users[0]?.basedIn).toBe("India");
  });
});

describe("UserCache handle-keyed promotion & About sheet unknown handle", () => {
  it("promotes handle-keyed user (@alice) when numeric userId arrives later without losing basedIn", () => {
    const cache = new UserCache(100);
    cache.put(
      {
        userId: "@alice",
        screenName: "alice",
        location: null,
        basedIn: "India",
        connectedVia: null,
        lang: null,
        locationAccurate: false,
      },
      NOW,
    );
    expect(cache.byScreenName("alice")?.basedIn).toBe("India");

    cache.put(
      {
        userId: "555",
        screenName: "alice",
        location: "",
        basedIn: null,
        connectedVia: null,
        lang: "en",
        locationAccurate: null,
      },
      NOW + 1000,
    );
    expect(cache.peek("@alice")).toBeUndefined();
    expect(cache.peek("555")).toMatchObject({
      userId: "555",
      screenName: "alice",
      basedIn: "India",
      locationAccurate: false,
    });
    expect(cache.byScreenName("alice")?.userId).toBe("555");
  });

  it("detects 'might not represent' doubt text in aboutSheetSignals and role=article fallback in findTweetArticles", () => {
    document.body.innerHTML = `
      <div role="dialog">
        <span>@bob</span>
        <div><span>Account based in</span></div>
        <div><span>India</span></div>
        <span>This might not represent their actual location</span>
      </div>
      <div role="article" id="xds-card">
        <a href="/bob/status/8888"><time>2m</time></a>
      </div>
    `;
    const signals = aboutSheetSignals(document, "/bob/about");
    expect(signals).toEqual({
      handle: "bob",
      basedIn: "India",
      connectedVia: null,
      locationAccurate: false,
    });
    expect(findTweetArticles(document).map((e) => e.id)).toEqual(["xds-card"]);
  });

  it("caches visited About sheet even when the handle was not previously in userCache", async () => {
    document.body.innerHTML = `
      <article id="a1"><a href="/newuser/status/999"><time>1m</time></a></article>
      <div role="dialog">
        <span>@newuser</span>
        <div><span>Account based in</span></div>
        <div><span>India</span></div>
        <span>Country or region may not be accurate</span>
      </div>
    `;
    const areaData: Record<string, unknown> = { enabled: true, hiddenCountryCodes: ["IN"] };
    const area = {
      get: vi.fn(async () => ({ ...areaData })),
      set: vi.fn(async (items: Record<string, unknown>) => void Object.assign(areaData, items)),
      remove: vi.fn(async () => undefined),
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    };
    const controller = new ContentController({
      win: {
        ...window,
        location: { origin: "https://x.com", pathname: "/newuser/about" },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        postMessage: vi.fn(),
        requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
      } as unknown as Window,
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
    controller.flushPass();
    expect(controller.userCache.byScreenName("newuser")).toMatchObject({
      basedIn: "India",
      locationAccurate: false,
    });
    expect(document.getElementById("a1")?.getAttribute(HIDE_ATTR)).toContain("India");
    controller.stop();
  });
});
