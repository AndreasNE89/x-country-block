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
  SESSION_HELP_TEXT,
} from "../src/paid-page.ts";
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
