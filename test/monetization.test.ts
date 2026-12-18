import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { ContentController } from "../src/content/controller.ts";
import { startPopup } from "../src/popup/app.ts";
import { findTweetArticles, layoutBox, viewerHandle } from "../src/shared/hide-dom.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const popupHtml = readFileSync(join(root, "src/popup/popup.html"), "utf8").replace(
  /<link rel="stylesheet"[^>]*>/g,
  "",
);

describe("Tamis monetization & recovery hardening", () => {
  it("supports [data-testid='tweet'] fallback without duplicating outer <article> cards", () => {
    document.body.innerHTML = `
      <div data-testid="tweet">
        <a href="/alice/status/101"><time>1h</time></a>
      </div>
      <article>
        <div data-testid="tweet">
          <a href="/bob/status/202"><time>2h</time></a>
        </div>
      </article>
      <a aria-label="Profile" href="/signed_in_user">Profile</a>
    `;
    const cards = findTweetArticles(document);
    expect(cards).toHaveLength(2);
    expect(cards[0]!.tagName).toBe("DIV");
    expect(cards[1]!.tagName).toBe("ARTICLE");
    expect(viewerHandle(document)).toBe("signed_in_user");
  });

  it("handles DOM drift & MutationObserver non-element/throwing targets with zero errors", async () => {
    const controller = new ContentController({
      win: window,
      doc: document,
      area: null,
      runtime: null,
      incognito: true,
    });
    await controller.start();
    // Force active filter so onMutations exercises invalidation path.
    (controller as unknown as { state: { current: { enabled: boolean; hiddenCountryCodes: string[] } } }).state.current.enabled = true;
    (controller as unknown as { state: { current: { enabled: boolean; hiddenCountryCodes: string[] } } }).state.current.hiddenCountryCodes = ["NO"];

    const badTarget = {
      closest: () => {
        throw new Error("detached DOM");
      },
    } as unknown as Node;
    expect(() =>
      (controller as unknown as { onMutations: (r: MutationRecord[]) => void }).onMutations([
        { target: document.createTextNode("text") } as unknown as MutationRecord,
        { target: badTarget } as unknown as MutationRecord,
      ]),
    ).not.toThrow();
    expect(layoutBox({} as HTMLElement)).toEqual({});
    controller.stop();
  });

  it("shows free-tier clarification after 7-day trial expiry and populates footer links", async () => {
    document.documentElement.innerHTML = popupHtml;
    const now = Date.UTC(2026, 11, 18, 12);
    const popup = startPopup({
      api: {
        i18n: { getUILanguage: () => "en" },
        runtime: { getManifest: () => ({ version: "0.4.0" }), sendMessage: async () => ({ ok: true, count: 0 }) },
        storage: {
          local: {
            get: async () => ({
              filterMode: "only",
              trialStartedAt: now - 9 * 86_400_000,
              hiddenCountryCodes: ["NO"],
            }),
            set: async () => undefined,
            remove: async () => undefined,
            onChanged: { addListener: () => undefined, removeListener: () => undefined },
          },
        },
        tabs: { query: async () => [{ id: 1, url: "https://x.com/home" }], create: vi.fn() },
        permissions: { contains: async () => false },
      } as unknown as typeof chrome,
      doc: document,
      now: () => now,
      pollMs: 0,
      firefox: false,
    });
    await popup.ready;

    document.getElementById("pro-expand")!.click();
    const freeNote = document.getElementById("pro-free-note")!;
    expect(freeNote.hidden).toBe(false);
    expect(freeNote.textContent).toContain("stay free");

    const feedback = document.getElementById("feedback-link") as HTMLAnchorElement;
    expect(feedback.href).toContain("ext=tamis");
    expect(feedback.href).toContain("v=0.4.0");

    const siblings = [...document.querySelectorAll("#footer-siblings a")].map((a) => a.textContent);
    expect(siblings).toEqual(["StampStack", "TagSentry", "Brolly", "Clipwell"]);
    popup.dispose();
  });
});
