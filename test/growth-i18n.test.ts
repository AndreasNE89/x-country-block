import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createFocusRecorder } from "../src/background/rate-card.ts";
import { localizeDom, t } from "../src/shared/i18n.ts";
import { addFocusDay, FOCUS_TRIAL_KEY, parseFocusDays } from "../src/shared/rate-card.ts";
import { siblingLinks } from "../src/shared/siblings.ts";
import { showSiblingsLine } from "../src/paid-page.ts";
import { proView, TRIAL_ENDED_TEXT, trialEndedText } from "../src/popup/pro.ts";
import { emptySettings } from "../src/shared/settings.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCALES_DIR = join(root, "src/_locales");
type Entry = { message: string; placeholders?: Record<string, { content: string }> };
const read = (lang: string): Record<string, Entry> =>
  JSON.parse(readFileSync(join(LOCALES_DIR, lang, "messages.json"), "utf8"));
const en = read("en");
const locales = readdirSync(LOCALES_DIR);

describe("locale catalogues", () => {
  it("ships English plus the six listing languages", () => {
    expect(locales.sort()).toEqual(["de", "en", "es", "fr", "ja", "pt_BR", "tr"]);
  });

  it.each(locales)("%s has every English key, and keeps every placeholder", (lang) => {
    const cat = read(lang);
    expect(Object.keys(cat).sort()).toEqual(Object.keys(en).sort());
    for (const [key, entry] of Object.entries(en)) {
      for (const name of Object.keys(entry.placeholders ?? {})) {
        expect(cat[key].message, `${lang} ${key}`).toContain(`$${name.toUpperCase()}$`);
        expect(cat[key].placeholders?.[name]?.content, `${lang} ${key}`).toBe(entry.placeholders?.[name]?.content);
      }
    }
  });

  it.each(locales)("%s never uses the local word for block", (lang) => {
    // The sibling lines describe StampStack, which really is an ad blocker.
    const text = Object.entries(read(lang))
      .filter(([key]) => !key.startsWith("sibling"))
      .map(([, entry]) => entry.message)
      .join(" ");
    // "Unlock" (desbloquear, débloquer) is fine; describing the filter as blocking is not.
    expect(text).not.toMatch(/(?<!\p{L})(block|bloquear|bloquer|blockieren|engelle)|ブロック/iu);
  });

  it("names every popup.html key in the English catalogue", () => {
    const html = readFileSync(join(root, "src/popup/popup.html"), "utf8");
    const keys = [...html.matchAll(/data-i18n(?:-aria|-title|-placeholder)?="(\w+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(30);
    for (const key of keys) expect(en[key], key).toBeDefined();
  });
});

describe("t()", () => {
  afterEach(() => {
    delete (globalThis as { chrome?: unknown }).chrome;
  });

  it("falls back to English with placeholders filled when the browser API is absent", () => {
    expect(t("countOnTab", 14)).toBe("14 on this tab");
    expect(t("tabWithCount", ["Countries", 3])).toBe("Countries · 3");
    expect(t("unlockPrice", "$5.99")).toBe("Unlock $5.99");
    expect(t("no_such_key")).toBe("no_such_key");
  });

  it("prefers the browser's message", () => {
    (globalThis as { chrome?: unknown }).chrome = { i18n: { getMessage: () => "Hallo" } };
    expect(t("statusHiding")).toBe("Hallo");
  });

  it("localizes markup but keeps child elements", () => {
    (globalThis as { chrome?: unknown }).chrome = {
      i18n: { getMessage: (key: string) => ({ modeOnly: "Nur anzeigen", notNow: "Nicht jetzt" })[key] ?? "" },
    };
    document.body.innerHTML =
      '<button data-i18n="modeOnly">Only show <span class="pill">PRO</span></button>' +
      '<button data-i18n-aria="notNow" aria-label="Not now">×</button>';
    localizeDom(document);
    const [only, close] = document.querySelectorAll("button");
    expect(only.textContent).toBe("Nur anzeigen PRO");
    expect(only.querySelector(".pill")).not.toBeNull();
    expect(close.getAttribute("aria-label")).toBe("Nicht jetzt");
  });
});

describe("trial recap", () => {
  it("says how many days Focus mode ran during the trial", () => {
    expect(trialEndedText(0)).toBe(TRIAL_ENDED_TEXT);
    expect(trialEndedText(1)).toBe("Your free trial has ended. You used Focus mode on 1 day of it.");
    expect(trialEndedText(4)).toBe("Your free trial has ended. You used Focus mode on 4 days of it.");
  });

  it("puts the recap on the card after an ended trial", () => {
    const settings = { ...emptySettings(), trialStartedAt: 1, trialExpired: true };
    expect(proView(settings, true, Date.now(), 3).card?.notice).toContain("on 3 days");
  });

  it("keeps one entry per day", () => {
    expect(addFocusDay(["2026-12-01"], "2026-12-01")).toBeNull();
    expect(addFocusDay(undefined, "2026-12-02")).toEqual(["2026-12-02"]);
    expect(parseFocusDays(["a", 3, "b"])).toEqual(["a", "b"]);
  });

  function memory(data: Record<string, unknown>) {
    return {
      data,
      get: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, data[k]])),
      set: async (items: Record<string, unknown>) => void Object.assign(data, items),
    };
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("records a day only while a trial runs in Focus mode", async () => {
    const now = Date.UTC(2026, 11, 15, 12);
    const trial = memory({ filterMode: "only", onlyShowPaid: false, trialStartedAt: now - 1000 });
    createFocusRecorder({ storage: trial, now: () => now })(3);
    await flush();
    expect((trial.data[FOCUS_TRIAL_KEY] as string[]).length).toBe(1);

    const paid = memory({ filterMode: "only", onlyShowPaid: true, trialStartedAt: now - 1000 });
    createFocusRecorder({ storage: paid, now: () => now })(3);
    await flush();
    expect(paid.data[FOCUS_TRIAL_KEY]).toBeUndefined();

    const hide = memory({ filterMode: "hide", trialStartedAt: now - 1000 });
    createFocusRecorder({ storage: hide, now: () => now })(3);
    await flush();
    expect(hide.data[FOCUS_TRIAL_KEY]).toBeUndefined();
  });
});

describe("sibling links", () => {
  it("links the Chrome Web Store on Chrome and only AMO listings on Firefox", () => {
    const chrome = siblingLinks(false);
    expect(chrome.map((l) => l.name)).toEqual(["StampStack", "TagSentry", "Brolly", "Clipwell"]);
    expect(chrome.every((l) => l.url.startsWith("https://chromewebstore.google.com/detail/"))).toBe(true);
    const firefox = siblingLinks(true);
    expect(firefox.map((l) => l.name)).toEqual(["Brolly", "Clipwell"]);
    expect(firefox.every((l) => l.url.startsWith("https://addons.mozilla.org/firefox/addon/"))).toBe(true);
  });
});

describe("thank-you page siblings line", () => {
  it("adds one line of links and does not repeat it", () => {
    document.body.innerHTML = '<p id="paid-note">ok</p>';
    showSiblingsLine(document, false);
    showSiblingsLine(document, false);
    const lines = document.querySelectorAll("#paid-siblings");
    expect(lines.length).toBe(1);
    expect([...lines[0].querySelectorAll("a")].map((a) => a.textContent)).toEqual(["StampStack", "TagSentry", "Brolly", "Clipwell"]);
  });
});
