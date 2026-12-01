import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirmPaidPage,
  PAID_CONSENT_TEXT,
  PAID_FAILED_TEXT,
  PAID_LIMIT_TEXT,
  PAID_UNLOCKED_TEXT,
  PAID_UNPAID_TEXT,
  pageRatingLinks,
  RATE_FEEDBACK_TEXT,
  RATE_LEAD_TEXT,
  RATE_REVIEW_TEXT,
  type RatingLinks,
  SESSION_HELP_TEXT,
} from "../src/paid-page.ts";
import { RATE_CARD_KEY, RATE_DONE_MESSAGE } from "../src/shared/rate-card.ts";
import { PAID_PAGE_MATCH } from "../src/shared/stripe.ts";
import { VERIFY_MESSAGE } from "../src/shared/verify.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SID = "cs_live_a1B2c3";

describe("PAID_PAGE_MATCH", () => {
  it("should be the paid-page content-script match in both manifests", () => {
    for (const file of ["manifest.json", "manifest.firefox.json"]) {
      const manifest = JSON.parse(readFileSync(join(ROOT, file), "utf8")) as {
        content_scripts: { matches: string[]; js: string[] }[];
      };
      const paid = manifest.content_scripts.find((entry) => entry.js.includes("paid-page.js"));
      expect(paid?.matches, file).toEqual([PAID_PAGE_MATCH]);
    }
  });

  it("should not add permissions or hosts for the verify server", () => {
    for (const file of ["manifest.json", "manifest.firefox.json"]) {
      const manifest = JSON.parse(readFileSync(join(ROOT, file), "utf8")) as {
        permissions: string[];
        host_permissions: string[];
      };
      expect(manifest.permissions, file).toEqual(["storage"]);
      expect(manifest.host_permissions, file).toEqual(["https://x.com/*", "https://twitter.com/*"]);
    }
  });
});

describe("confirmPaidPage", () => {
  beforeEach(() => {
    document.body.innerHTML = "<h1>Privacy</h1><p>Text</p>";
  });

  it("should ask the background script to verify the session and show the unlock", async () => {
    document.body.innerHTML = '<h1>Privacy</h1><p id="paid-note" hidden>Pro unlocked.</p>';
    const send = vi.fn(async () => ({ status: "paid" }));
    expect(await confirmPaidPage(document, SID, send)).toBe("paid");
    expect(send).toHaveBeenCalledWith({ type: VERIFY_MESSAGE, sessionId: SID });
    const note = document.getElementById("paid-note") as HTMLElement;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(PAID_UNLOCKED_TEXT);
    expect(note.getAttribute("role")).toBe("status");
  });

  it("should leave the page's own #paid-note to the page's light or dark styles", async () => {
    document.body.innerHTML = '<h1>Privacy</h1><p id="paid-note" hidden>Pro unlocked.</p>';
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }));
    expect(document.getElementById("paid-note")?.getAttribute("style")).toBeNull();
  });

  it("should add its own notice and purchase code when the page has none", async () => {
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }));
    const note = document.getElementById("paid-note") as HTMLElement;
    expect(note.textContent).toBe(PAID_UNLOCKED_TEXT);
    expect(document.body.firstElementChild).toBe(note);
    expect(note.getAttribute("style")).toContain("border-left");
    expect(document.getElementById("paid-session-id")?.textContent).toBe(SID);
    expect(document.getElementById("paid-session")?.textContent).toContain(SESSION_HELP_TEXT);
  });

  it("should fill the page's own purchase-code box", async () => {
    document.body.innerHTML =
      '<p id="paid-note" hidden></p><div id="paid-session" hidden><p>Code</p><code id="paid-session-id"></code></div>';
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }));
    expect((document.getElementById("paid-session") as HTMLElement).hidden).toBe(false);
    expect(document.getElementById("paid-session-id")?.textContent).toBe(SID);
    expect(document.querySelectorAll("#paid-session-id")).toHaveLength(1);
  });

  it("should explain a device limit or an unpaid session", async () => {
    await confirmPaidPage(document, SID, async () => ({ status: "limit" }));
    expect(document.getElementById("paid-note")?.textContent).toBe(PAID_LIMIT_TEXT);
    expect(PAID_LIMIT_TEXT).toContain("3 devices");
    await confirmPaidPage(document, SID, async () => ({ status: "unpaid" }));
    expect(document.getElementById("paid-note")?.textContent).toBe(PAID_UNPAID_TEXT);
  });

  it("should send Firefox users to the popup's Confirm your purchase", async () => {
    await confirmPaidPage(document, SID, async () => ({ status: "consent" }));
    expect(document.getElementById("paid-note")?.textContent).toBe(PAID_CONSENT_TEXT);
    expect(PAID_CONSENT_TEXT).toContain("Confirm your purchase");
  });

  it("should point to Retry when the extension or the server does not confirm", async () => {
    await confirmPaidPage(document, SID, async () => {
      throw new Error("Receiving end does not exist");
    });
    expect(document.getElementById("paid-note")?.textContent).toBe(PAID_FAILED_TEXT);
    await confirmPaidPage(document, SID, async () => undefined);
    expect(document.getElementById("paid-note")?.textContent).toBe(PAID_FAILED_TEXT);
    await confirmPaidPage(document, SID, async () => ({ ok: true }));
    expect(document.getElementById("paid-note")?.textContent).toBe(PAID_FAILED_TEXT);
  });
});

describe("rating line on the thank-you page", () => {
  const LINKS: RatingLinks = {
    reviewUrl: "https://chromewebstore.google.com/detail/abc/reviews",
    feedbackUrl: "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/feedback?ext=tamis&v=0.3.1&lang=en",
  };
  const line = () => document.getElementById("paid-rate") as HTMLElement | null;
  const shown = () => Boolean(line() && !line()!.hidden);

  beforeEach(() => {
    document.body.innerHTML = '<h1>Privacy</h1><p id="paid-note" hidden></p><div id="paid-session" hidden></div>';
  });

  it("should offer Rate it and Something's off? together under the unlock note", async () => {
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }), LINKS);
    expect(shown()).toBe(true);
    expect(line()?.textContent).toBe(`${RATE_LEAD_TEXT} ${RATE_REVIEW_TEXT} · ${RATE_FEEDBACK_TEXT}`);
    expect(RATE_LEAD_TEXT).toBe("Enjoying Tamis? A quick rating helps other people find it.");
    const review = document.getElementById("paid-rate-review") as HTMLAnchorElement;
    const feedback = document.getElementById("paid-rate-feedback") as HTMLAnchorElement;
    expect(review.textContent).toBe("Rate it");
    expect(review.href).toBe(LINKS.reviewUrl);
    expect(feedback.textContent).toBe("Something's off?");
    expect(feedback.href).toBe(LINKS.feedbackUrl);
    for (const link of [review, feedback]) {
      expect(link.target).toBe("_blank");
      expect(link.rel).toBe("noopener noreferrer");
    }
    // Right under the note, above the purchase code.
    expect(document.getElementById("paid-note")?.nextElementSibling).toBe(line());
    expect(line()?.nextElementSibling?.id).toBe("paid-session");
  });

  it("should show nothing to rate unless the payment is confirmed", async () => {
    for (const status of ["limit", "unpaid", "consent", "retry"]) {
      await confirmPaidPage(document, SID, async () => ({ status }), LINKS);
      expect(shown(), status).toBe(false);
    }
  });

  it("should hide the line again when a later check does not confirm", async () => {
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }), LINKS);
    expect(shown()).toBe(true);
    await confirmPaidPage(document, SID, async () => ({ status: "retry" }), LINKS);
    expect(shown()).toBe(false);
    expect(document.querySelectorAll("#paid-rate")).toHaveLength(1);
  });

  it("should mark the popup rate card done when either link is used", async () => {
    for (const id of ["paid-rate-review", "paid-rate-feedback"]) {
      document.body.innerHTML = '<p id="paid-note" hidden></p>';
      const send = vi.fn(async (message: unknown) =>
        (message as { type?: string }).type === VERIFY_MESSAGE ? { status: "paid" } : undefined,
      );
      await confirmPaidPage(document, SID, send, LINKS);
      const link = document.getElementById(id) as HTMLAnchorElement;
      link.addEventListener("click", (event) => event.preventDefault());
      link.click();
      expect(send, id).toHaveBeenLastCalledWith({ type: RATE_DONE_MESSAGE });
    }
  });

  it("should count a middle click as using the link", async () => {
    const send = vi.fn(async () => ({ status: "paid" }));
    await confirmPaidPage(document, SID, send, LINKS);
    const link = document.getElementById("paid-rate-review") as HTMLAnchorElement;
    link.dispatchEvent(new MouseEvent("auxclick", { button: 2, bubbles: true }));
    expect(send).not.toHaveBeenCalledWith({ type: RATE_DONE_MESSAGE });
    link.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
    expect(send).toHaveBeenLastCalledWith({ type: RATE_DONE_MESSAGE });
  });

  it("should keep the page working when the extension is gone", async () => {
    let calls = 0;
    const send = () => {
      calls += 1;
      if (calls === 1) return Promise.resolve({ status: "paid" });
      throw new Error("Extension context invalidated.");
    };
    await confirmPaidPage(document, SID, send, LINKS);
    expect(() => (document.getElementById("paid-rate-feedback") as HTMLAnchorElement).click()).not.toThrow();
  });

  it("should not ask someone who already rated, sent feedback or said Not now twice", async () => {
    for (const state of ["done", "never"]) {
      const readRateCard = async () => ({ installedAt: 1, wins: 5, state, dismissals: 2 });
      await confirmPaidPage(document, SID, async () => ({ status: "paid" }), { ...LINKS, readRateCard });
      expect(shown(), state).toBe(false);
    }
    const pending = async () => ({ installedAt: 1, wins: 0, state: "pending", dismissals: 0 });
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }), { ...LINKS, readRateCard: pending });
    expect(shown()).toBe(true);
  });

  it("should still show the line when the record cannot be read", async () => {
    const readRateCard = async () => {
      throw new Error("storage unavailable");
    };
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }), { ...LINKS, readRateCard });
    expect(shown()).toBe(true);
  });

  it("should leave the page as before without rating links", async () => {
    await confirmPaidPage(document, SID, async () => ({ status: "paid" }));
    expect(line()).toBeNull();
  });
});

describe("pageRatingLinks", () => {
  function api(over: Record<string, unknown> = {}) {
    return {
      runtime: { id: "abcdefghijklmnop", getManifest: () => ({ version: "0.3.1", name: "Tamis" }) },
      i18n: { getUILanguage: () => "nb-NO" },
      storage: { local: { get: vi.fn(async () => ({ [RATE_CARD_KEY]: { state: "done" } })) } },
      ...over,
    } as unknown as typeof chrome;
  }
  const nav = (userAgent: string) => ({ userAgent, language: "de-DE" }) as Navigator;
  const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";

  it("should use this store's review page and the feedback page the popup uses", async () => {
    const links = pageRatingLinks(api(), false, nav(CHROME_UA));
    expect(links.reviewUrl).toBe("https://chromewebstore.google.com/detail/abcdefghijklmnop/reviews");
    expect(links.feedbackUrl).toBe(
      "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/feedback?ext=tamis&v=0.3.1&lang=nb",
    );
    expect(await links.readRateCard?.()).toEqual({ state: "done" });
  });

  it("should send Edge and Firefox users to their own stores", () => {
    expect(pageRatingLinks(api(), false, nav(`${CHROME_UA} Edg/131.0`)).reviewUrl).toBe(
      "https://microsoftedge.microsoft.com/addons/detail/abcdefghijklmnop",
    );
    expect(pageRatingLinks(api(), true, nav("Mozilla/5.0 Firefox/140.0")).reviewUrl).toBe(
      "https://addons.mozilla.org/firefox/addon/x-country-block/reviews/",
    );
  });

  it("should fall back to the page language and an empty version", () => {
    const links = pageRatingLinks(
      api({
        runtime: {
          id: "abcdefghijklmnop",
          getManifest: () => {
            throw new Error("gone");
          },
        },
        i18n: undefined,
      }),
      false,
      nav(CHROME_UA),
    );
    expect(links.feedbackUrl).toBe(
      "https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/feedback?ext=tamis&v=&lang=de",
    );
  });
});
