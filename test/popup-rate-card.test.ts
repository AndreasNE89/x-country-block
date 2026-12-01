import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startPopup, type PopupHandle } from "../src/popup/app.ts";
import { LATER_MS, MIN_AGE_MS, RATE_CARD_KEY, type RateCardRecord } from "../src/shared/rate-card.ts";

const NOW = 1_700_000_000_000;
const HTML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/popup/popup.html"), "utf8");
const BODY = (/<body[^>]*>([\s\S]*)<\/body>/.exec(HTML)?.[1] ?? "").replace(/<script[\s\S]*?<\/script>/g, "");

type Raw = Record<string, unknown>;

const ELIGIBLE: RateCardRecord = { installedAt: NOW - MIN_AGE_MS, wins: 5, winDays: [], state: "pending", dismissals: 0 };

let handle: PopupHandle | null = null;

async function open(initial: Raw, tabUrl = "https://x.com/home", count = 12, pollMs = 0) {
  document.body.innerHTML = BODY;
  const data: Raw = structuredClone(initial);
  const api = {
    storage: {
      local: {
        get: vi.fn(async (keys: readonly string[]) =>
          Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, structuredClone(data[key])])),
        ),
        set: vi.fn(async (items: Raw) => void Object.assign(data, structuredClone(items))),
        remove: vi.fn(async () => undefined),
        onChanged: { addListener: () => undefined },
      },
    },
    tabs: {
      query: vi.fn(async () => [{ id: 7, url: tabUrl }]),
      sendMessage: vi.fn(async () => ({ ok: true, count, version: "0.2.0" })),
      reload: vi.fn(async () => undefined),
      create: vi.fn(async () => ({})),
      remove: vi.fn(async () => undefined),
    },
    permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
    action: {},
    runtime: { id: "abcdefghijklmnop", getManifest: () => ({ version: "0.2.0", name: "Tamis" }) },
    i18n: { getUILanguage: () => "nb-NO" },
  };
  handle = startPopup({ api: api as unknown as typeof chrome, doc: document, now: () => NOW, prod: true, pollMs });
  await handle.ready;
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { api, data };
}

const card = () => document.getElementById("rate-card") as HTMLElement;
const click = (id: string) => (document.getElementById(id) as HTMLButtonElement).click();

afterEach(() => {
  handle?.dispose();
  handle = null;
});

describe("popup rate card", () => {
  it("should show once eligible, with both actions and a Not now close", async () => {
    await open({ [RATE_CARD_KEY]: ELIGIBLE });
    expect(card().hidden).toBe(false);
    expect(document.getElementById("rate-title")?.textContent).toBe("Enjoying Tamis?");
    expect(document.getElementById("rate-review")?.textContent).toBe("Rate it");
    expect(document.getElementById("rate-feedback")?.textContent).toBe("Something's off?");
    expect(document.getElementById("rate-close")?.getAttribute("aria-label")).toBe("Not now");
  });

  it("should stay hidden before it is eligible or with no record", async () => {
    await open({ [RATE_CARD_KEY]: { ...ELIGIBLE, wins: 4 } });
    expect(card().hidden).toBe(true);
    handle?.dispose();
    await open({});
    expect(card().hidden).toBe(true);
  });

  it("should wait for an X tab where Tamis has set something aside", async () => {
    await open({ [RATE_CARD_KEY]: ELIGIBLE }, "https://x.com/home", 0);
    expect(card().hidden).toBe(true);
    handle?.dispose();
    await open({ [RATE_CARD_KEY]: ELIGIBLE }, "https://example.com/");
    expect(card().hidden).toBe(true);
    handle?.dispose();
    await open({ [RATE_CARD_KEY]: ELIGIBLE }, "https://x.com/home", 1);
    expect(card().hidden).toBe(false);
  });

  it("should not pop in when the tab starts setting things aside while the popup is open", async () => {
    const { api } = await open({ [RATE_CARD_KEY]: ELIGIBLE }, "https://x.com/home", 0, 10);
    expect(card().hidden).toBe(true);
    api.tabs.sendMessage.mockResolvedValue({ ok: true, count: 5, version: "0.2.0" });
    const probes = api.tabs.sendMessage.mock.calls.length;
    await vi.waitFor(() => expect(api.tabs.sendMessage.mock.calls.length).toBeGreaterThan(probes + 1));
    expect(card().hidden).toBe(true);
  });

  it("should not vanish when the tab's count drops to 0 while the popup is open", async () => {
    const { api } = await open({ [RATE_CARD_KEY]: ELIGIBLE }, "https://x.com/home", 12, 10);
    expect(card().hidden).toBe(false);
    api.tabs.sendMessage.mockResolvedValue({ ok: true, count: 0, version: "0.2.0" });
    const probes = api.tabs.sendMessage.mock.calls.length;
    await vi.waitFor(() => expect(api.tabs.sendMessage.mock.calls.length).toBeGreaterThan(probes + 1));
    expect(card().hidden).toBe(false);
  });

  it("should give way to the Focus mode offer", async () => {
    await open({ [RATE_CARD_KEY]: ELIGIBLE });
    click("mode-only");
    expect(document.getElementById("pro-card")?.hidden).toBe(false);
    expect(card().hidden).toBe(true);
    click("pro-close");
    expect(card().hidden).toBe(false);
  });

  it("should give way to a trial or locked-mode line", async () => {
    await open({ [RATE_CARD_KEY]: ELIGIBLE, filterMode: "only", trialStartedAt: NOW - 1000 });
    expect(document.getElementById("trial-row")?.hidden).toBe(false);
    expect(card().hidden).toBe(true);
  });

  it("should open the Chrome Web Store reviews on Rate it and be done", async () => {
    const { api, data } = await open({ [RATE_CARD_KEY]: ELIGIBLE });
    click("rate-review");
    expect(api.tabs.create).toHaveBeenCalledWith({
      url: "https://chromewebstore.google.com/detail/abcdefghijklmnop/reviews",
    });
    expect(card().hidden).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((data[RATE_CARD_KEY] as RateCardRecord).state).toBe("done");
  });

  it("should open the feedback page on Something's off and be done", async () => {
    const { api, data } = await open({ [RATE_CARD_KEY]: ELIGIBLE });
    click("rate-feedback");
    expect(api.tabs.create).toHaveBeenCalledWith({
      url: "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/feedback?ext=tamis&v=0.2.0&lang=nb",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((data[RATE_CARD_KEY] as RateCardRecord).state).toBe("done");
  });

  it("should put Not now off for 30 days", async () => {
    const { api, data } = await open({ [RATE_CARD_KEY]: ELIGIBLE });
    click("rate-close");
    expect(card().hidden).toBe(true);
    expect(api.tabs.create).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(data[RATE_CARD_KEY]).toMatchObject({ state: "later", laterUntil: NOW + LATER_MS, dismissals: 1 });
  });
});
