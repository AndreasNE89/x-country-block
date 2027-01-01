import { feedbackUrl, uiLang } from "../shared/feedback.ts";
import { localizeDom, t } from "../shared/i18n.ts";
import { FOCUS_TRIAL_KEY, parseFocusDays } from "../shared/rate-card.ts";
import { hasPurchaseConsent, requestPurchaseConsent } from "../shared/data-consent.ts";
import {
  ALL_SURFACES,
  effectiveExemptFollowing,
  effectiveFilterInaccurateLocation,
  effectiveFilterLocationMismatch,
  effectiveFilterQuotes,
  effectiveFilterReposts,
  effectiveMatchLogic,
  exportSettingsBackup,
  parseSettings,
  parseSettingsBackup,
  SETTINGS_KEYS,
  type SettingsKey,
} from "../shared/settings.ts";
import { siblingLinks } from "../shared/siblings.ts";
import { STRIPE_PAYMENT_LINK } from "../shared/stripe.ts";
import {
  parseSessionInput,
  SESSION_KEY,
  VERIFY_KEYS,
  VERIFY_MESSAGE,
  VERIFY_STATE_KEY,
  VERIFY_CONSENT_TEXT,
  VERIFY_DENIED_TEXT,
  VERIFY_LIMIT_TEXT,
  VERIFY_RETRY_TEXT,
  VERIFY_UNLOCKED_NOTE,
  VERIFY_UNLOCKED_TEXT,
  VERIFY_UNPAID_TEXT,
  verifyNote,
  verifyStateFromUnknown,
  verifyStatusOf,
  type VerifyState,
  type VerifyStatus,
} from "../shared/verify.ts";
import type { FilterMode, FilterSurface, MatchLogic, Settings } from "../shared/types.ts";
import { addHandle, removeHandle } from "./accounts.ts";
import { catalogRows, PICK_KINDS, type PickKind } from "./catalog.ts";
import { visibleOptionRows } from "./option-rows.ts";
import { extensionTabApi, paidPageAllowed, probePage, X_ORIGINS } from "./page.ts";
import {
  type Pick,
  PICK_FIELD,
  type PickField,
  picksOf,
  pickTotal,
  selectedPicks,
  tabLabel,
  tabName,
  toggleCode,
} from "./picks.ts";
import { applyPresetPatch, presetMatchesSettings, removePreset, savePreset } from "./presets.ts";
import { mountRateCard, type RateCardHandle } from "./rate-card.ts";
import { FOCUS_BODY, priceLine, type ProContext, proContextCopy, proView, trialButtonLabel, unlockLabel } from "./pro.ts";
import {
  keepOnlyMyLanguagePatch,
  previewHighlightPatch,
  showStarterPacks,
  starterLanguageLabel,
} from "./starters.ts";
import { countText, highlightHelp, type PageState, pageNote, statusSummary, statusText } from "./status.ts";

export type PopupOptions = {
  api: typeof chrome;
  doc: Document;
  now?: () => number;
  /** Production build: leaves out the dev-only "Test unlock" (so does __XCB_PROD__). */
  prod?: boolean;
  /** How often to re-check the active tab while the popup is open; 0 turns it off. */
  pollMs?: number;
  /** Firefox build: the purchase check needs the data-collection permission (default __XCB_FIREFOX__). */
  firefox?: boolean;
};

export type PopupHandle = {
  /** Resolves once the stored settings are shown and the active tab was checked. */
  ready: Promise<void>;
  dispose: () => void;
};

type Raw = Record<string, unknown>;
type ListField = PickField | "allowedHandles";

const DEFAULT_POLL_MS = 2000;
// After "Reload", keep saying so until the new page answers or this runs out.
const RELOAD_GRACE_MS = 10_000;
export const INVALID_CODE_TEXT = t("invalidCode");
const PICK_FIELDS: readonly PickField[] =["hiddenCountryCodes", "hiddenLanguageCodes", "hiddenRegionIds"];

export function startPopup(options: PopupOptions): PopupHandle {
  const { api, doc } = options;
  const now = options.now ?? Date.now;
  const prod = options.prod ?? true;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const firefox = options.firefox ?? __XCB_FIREFOX__;
  const tabApi = extensionTabApi(api);
  const events = new AbortController();

  localizeDom(doc);

  const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
    const node = doc.getElementById(id);
    if (!node) throw new Error(`popup.html is missing #${id}`);
    return node as T;
  };
  const on = <K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
  ) => target.addEventListener(type, listener as EventListener, { signal: events.signal });

  const ui = {
    enabled: $<HTMLButtonElement>("enabled"),
    status: $("status"),
    statusCount: $("status-count"),
    pageNote: $("page-note"),
    pageNoteText: $("page-note-text"),
    pageAction: $<HTMLButtonElement>("page-action"),
    modeGroup: $("mode"),
    modeHide: $<HTMLButtonElement>("mode-hide"),
    modeOnly: $<HTMLButtonElement>("mode-only"),
    trialRow: $("trial-row"),
    trialChip: $("trial-chip"),
    trialBuy: $<HTMLButtonElement>("trial-buy"),
    proExpand: $<HTMLButtonElement>("pro-expand"),
    proCard: $("pro-card"),
    proTitle: $("pro-title"),
    proTitleText: doc.getElementById("pro-title-text"),
    proClose: $<HTMLButtonElement>("pro-close"),
    proEnded: $("pro-ended"),
    proPreview: doc.getElementById("pro-preview"),
    proSuite: doc.getElementById("pro-suite"),
    proFreeNote: doc.getElementById("pro-free-note"),
    proBody: $("pro-body"),
    proPrice: $("pro-price"),
    proHint: $("pro-hint"),
    proPay: $<HTMLButtonElement>("pro-pay"),
    proTrial: $<HTMLButtonElement>("pro-trial"),
    proActions: $("pro-actions"),
    proHide: $<HTMLButtonElement>("pro-hide"),
    hideConfirm: $("hide-confirm"),
    hideKeep: $<HTMLButtonElement>("hide-keep"),
    hideClear: $<HTMLButtonElement>("hide-clear"),
    hideCancel: $<HTMLButtonElement>("hide-cancel"),
    proRestore: $<HTMLButtonElement>("pro-restore"),
    restoreForm: $<HTMLFormElement>("restore-form"),
    restoreInput: $<HTMLInputElement>("restore-input"),
    restoreSubmit: $<HTMLButtonElement>("restore-submit"),
    restoreError: $("restore-error"),
    verifyRow: $("verify-row"),
    verifyText: $("verify-text"),
    verifyRetry: $<HTMLButtonElement>("verify-retry"),
    verifyConfirm: $<HTMLButtonElement>("verify-confirm"),
    verifyDismiss: $<HTMLButtonElement>("verify-dismiss"),
    starterCard: doc.getElementById("starter-card"),
    starterLang: doc.getElementById("starter-lang") as HTMLButtonElement | null,
    starterHighlight: doc.getElementById("starter-highlight") as HTMLButtonElement | null,
    starterUndo: doc.getElementById("starter-undo"),
    starterUndoText: doc.getElementById("starter-undo-text"),
    starterUndoBtn: doc.getElementById("starter-undo-btn") as HTMLButtonElement | null,
    presetBar: doc.getElementById("preset-bar"),
    presetChips: doc.getElementById("preset-chips") as HTMLUListElement | null,
    presetAdd: doc.getElementById("preset-add") as HTMLButtonElement | null,
    presetAddPill: doc.getElementById("preset-add-pill"),
    presetForm: doc.getElementById("preset-form") as HTMLFormElement | null,
    presetInput: doc.getElementById("preset-input") as HTMLInputElement | null,
    presetCancel: doc.getElementById("preset-cancel") as HTMLButtonElement | null,
    presetError: doc.getElementById("preset-error"),
    logicBar: doc.getElementById("logic-bar"),
    logicGroup: doc.getElementById("logic-group"),
    logicOr: doc.getElementById("logic-or") as HTMLButtonElement | null,
    logicAnd: doc.getElementById("logic-and") as HTMLButtonElement | null,
    logicAndPill: doc.getElementById("logic-and-pill"),
    logicPreview: doc.getElementById("logic-preview"),
    rulesDetails: doc.getElementById("rules") as HTMLDetailsElement | null,
    rulesPill: doc.getElementById("rules-pill"),
    rulesBadge: doc.getElementById("rules-badge"),
    exemptFollowing: doc.getElementById("exempt-following") as HTMLButtonElement | null,
    followPreview: doc.getElementById("follow-preview"),
    surfacePills: doc.getElementById("surface-pills"),
    filterQuotes: doc.getElementById("filter-quotes") as HTMLButtonElement | null,
    quotesPreview: doc.getElementById("quotes-preview"),
    filterReposts: doc.getElementById("filter-reposts") as HTMLButtonElement | null,
    repostsPreview: doc.getElementById("reposts-preview"),
    filterInaccurate: doc.getElementById("filter-inaccurate") as HTMLButtonElement | null,
    inaccuratePreview: doc.getElementById("inaccurate-preview"),
    filterMismatch: doc.getElementById("filter-mismatch") as HTMLButtonElement | null,
    mismatchPreview: doc.getElementById("mismatch-preview"),
    backupExport: doc.getElementById("backup-export") as HTMLButtonElement | null,
    backupCopy: doc.getElementById("backup-copy") as HTMLButtonElement | null,
    backupImportToggle: doc.getElementById("backup-import-toggle") as HTMLButtonElement | null,
    backupImportBox: doc.getElementById("backup-import-box"),
    backupFile: doc.getElementById("backup-file") as HTMLInputElement | null,
    backupChoose: doc.getElementById("backup-choose") as HTMLButtonElement | null,
    backupApply: doc.getElementById("backup-apply") as HTMLButtonElement | null,
    backupPaste: doc.getElementById("backup-paste") as HTMLTextAreaElement | null,
    backupStatus: doc.getElementById("backup-status"),
    accountsDetails: doc.getElementById("accounts") as HTMLDetailsElement | null,
    accountsFollowHint: doc.getElementById("accounts-follow-hint") as HTMLButtonElement | null,
    markOnly: $<HTMLButtonElement>("mark-only"),
    markHelp: $("mark-help"),
    tray: $("tray"),
    chips: $<HTMLUListElement>("chips"),
    trayNote: $("tray-note"),
    clearAll: $<HTMLButtonElement>("clear-all"),
    undoClear: $<HTMLButtonElement>("undo-clear"),
    tabs: $("tabs"),
    panel: $("panel"),
    searchLabel: $("search-label"),
    search: $<HTMLInputElement>("search"),
    list: $<HTMLUListElement>("list"),
    empty: $("empty"),
    accountsCount: $("accounts-count"),
    handles: $<HTMLUListElement>("handles"),
    handleForm: $<HTMLFormElement>("handle-form"),
    handleInput: $<HTMLInputElement>("handle-input"),
    handleError: $("handle-error"),
    announce: $("announce"),
  };
  const tabButton = (kind: PickKind) => $<HTMLButtonElement>(`tab-${kind}`);

  // Stored values as last read or written; settings is always derived from it.
  let raw: Raw = {};
  let settings: Settings = parseSettings(raw, now());
  let loaded = false;
  let disposed = false;
  let tab: PickKind = "languages";
  let rendered = new Map<string, { li: HTMLLIElement; box: HTMLInputElement }>();
  let chipsKey: string | null = null;
  let handlesKey: string | null = null;
  let presetsKey: string | null = null;
  let cardOpen = false;
  let proContext: ProContext = "focus";
  let pendingProAction: { patch?: Raw; openPresetForm?: boolean } | null = null;
  let presetFormOpen = false;
  let presetMessage: string | null = null;
  let backupImportOpen = false;
  let backupMessage: { text: string; error: boolean } | null = null;
  let restoreOpen = false;
  let hideConfirmOpen = false;
  let page: PageState = { kind: "checking" };
  let reloadUntil = 0;
  // What the tray's Undo writes back: the cleared picks, plus the mode when clearing also changed it.
  let undo: Raw | null = null;
  let starterUndo: { prev: Raw; text: string } | null = null;
  let changedEarly = false;
  // Tamis may not run on its thank-you page, so a payment would not unlock on its own.
  let paidPageBlocked = false;
  // A purchase the background script could not confirm yet (stored apart from the settings).
  let verifyState: VerifyState | null = null;
  let storedSessionId: string | null = null;
  let verifying = false;
  let restoreMessage: string | null = null;
  // "Focus mode unlocked." after this popup's own check; kept in memory only, until ×.
  let unlockedShown = false;
  // Whether this popup opened on an X tab where Tamis had set something aside. Decided once,
  // on the tab's first answer, so the rate card never pops in or out under the pointer.
  let rateMoment: boolean | null = null;
  // Days Focus mode ran during the free trial (background/rate-card.ts), for the ended notice.
  let focusDays = 0;
  // Firefox: whether the data-collection permission the purchase check needs is granted
  // (null until read), and whether the user just turned the prompt down.
  let consentGranted: boolean | null = null;
  let consentDenied = false;
  let rateCard: RateCardHandle | null = null;

  // --- storage -------------------------------------------------------------

  // Storage work runs one task at a time, so a read-modify-write never interleaves with another.
  let queue: Promise<void> = Promise.resolve();
  // Keys with a queued or running write. A re-read leaves them alone, so a tick never flickers back.
  const inflight = new Map<string, number>();
  let resyncQueued = false;

  function enqueue(keys: readonly string[], task: () => Promise<unknown>): Promise<void> {
    for (const key of keys) inflight.set(key, (inflight.get(key) ?? 0) + 1);
    const next = queue
      .then(task)
      .catch(() => undefined)
      .then(() => {
        for (const key of keys) {
          const left = (inflight.get(key) ?? 1) - 1;
          if (left > 0) inflight.set(key, left);
          else inflight.delete(key);
        }
      });
    queue = next;
    return next;
  }

  function derive(): void {
    settings = parseSettings(raw, now());
  }

  function apply(items: Raw): void {
    const next = { ...raw };
    for (const [key, value] of Object.entries(items)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    raw = next;
    derive();
  }

  async function readFresh(keys: readonly SettingsKey[]): Promise<Raw> {
    const stored = await api.storage.local.get([...keys]);
    const out: Raw = {};
    for (const key of keys) out[key] = stored[key];
    return out;
  }

  /**
   * Re-reads every setting after a storage change. Reading, rather than trusting newValue,
   * keeps echoes of our own queued writes from arriving out of order.
   */
  function requestResync(): void {
    if (resyncQueued) return;
    resyncQueued = true;
    void enqueue([], async () => {
      resyncQueued = false;
      const fresh = await readFresh(SETTINGS_KEYS);
      apply(Object.fromEntries(Object.entries(fresh).filter(([key]) => !inflight.has(key))));
      paint();
    });
  }

  /** Writes exactly these keys, and shows the result straight away. */
  function write(items: Raw): Promise<void> {
    apply(items);
    paint();
    return enqueue(Object.keys(items), () => api.storage.local.set(items));
  }

  /** Read-modify-write of one list, so a change made in another popup is kept. */
  function updateList(field: ListField, change: (list: readonly string[]) => string[]): Promise<void> {
    apply({ [field]: change(settings[field]) });
    paint();
    return enqueue([field], async () => {
      const fresh = parseSettings(await readFresh([field]), now());
      const next = change(fresh[field]);
      // A later tick or Clear all on this field is already on screen. Showing `next` now would
      // flash an older state; the last queued write re-reads and shows the merged result.
      if ((inflight.get(field) ?? 0) <= 1) {
        apply({ [field]: next });
        paint();
      }
      await api.storage.local.set({ [field]: next });
    });
  }

  // --- painting ------------------------------------------------------------

  function paint(): void {
    if (disposed || !loaded) return;
    ui.enabled.setAttribute("aria-checked", String(settings.enabled));
    doc.body.classList.toggle("is-paused", !settings.enabled);
    paintStatus();
    paintMode();
    paintStarters();
    paintPresets();
    paintLogic();
    paintPro();
    paintVerify();
    paintTray();
    paintTabs();
    paintRows();
    paintRules();
    paintAccounts();
    rateCard?.paint();
  }

  /**
   * An offer, a payment message or a page warning is showing: the rate card stays out of the
   * way. It also needs the popup to have opened on an X tab where Tamis had set something
   * aside, so it asks at a moment the filter visibly works. That is decided once per popup
   * (rateMoment), not on every 2 s re-probe, so the card never appears or vanishes under the
   * pointer as the tab's count changes.
   */
  function rateCardBlocked(): boolean {
    if (!loaded || !ui.proCard.hidden || !ui.verifyRow.hidden || !ui.trialRow.hidden || !ui.pageAction.hidden) {
      return true;
    }
    return rateMoment !== true;
  }

  function paintStatus(): void {
    const summary = statusSummary(settings);
    // Only touch the live region when the sentence changes, so it is not re-announced.
    if (ui.status.textContent !== statusText(summary)) {
      const nodes: Node[] = [doc.createTextNode(summary.names ? `${summary.lead} ` : summary.lead)];
      if (summary.names) {
        const names = doc.createElement("strong");
        names.textContent = summary.names;
        nodes.push(names);
      }
      ui.status.replaceChildren(...nodes);
    }
    const count = countText(settings, page);
    ui.statusCount.hidden = count === null;
    ui.statusCount.textContent = count ?? "";
    const note = pageNote(page);
    ui.pageNote.hidden = note === null;
    ui.pageNoteText.textContent = note?.text ?? "";
    ui.pageAction.hidden = !note?.action;
    ui.pageAction.dataset.action = note?.action ?? "";
    ui.pageAction.textContent = note?.action === "allow" ? t("btnAllow") : note?.action === "reload" ? t("btnReload") : "";
  }

  function setRadio(button: HTMLButtonElement, checked: boolean): void {
    button.setAttribute("aria-checked", String(checked));
    button.tabIndex = checked ? 0 : -1;
  }

  function paintMode(): void {
    const only = settings.filterMode === "only";
    setRadio(ui.modeHide, !only);
    setRadio(ui.modeOnly, only);
    ui.markOnly.setAttribute("aria-checked", String(settings.markOnly));
    const help = highlightHelp(settings);
    ui.markHelp.textContent = help;
    // The row has one line for its label; sighted mouse users get the help as a tooltip.
    ui.markOnly.title = help;
  }

  function paintPro(): void {
    const view = proView(settings, cardOpen, now(), focusDays);
    if (!view.card) {
      cardOpen = false;
      restoreOpen = false;
      hideConfirmOpen = false;
      pendingProAction = null;
    }
    // One line under the mode switch: the trial's days left, or (Only show stuck on a
    // locked mode) a reminder with the way into the card.
    const line = view.trialChip ?? view.stuckChip;
    ui.trialRow.hidden = line === null;
    ui.trialChip.textContent = line ?? "";
    ui.trialBuy.hidden = view.trialChip === null;
    ui.proExpand.hidden = view.stuckChip === null;
    ui.proCard.hidden = view.card === null;
    doc.body.classList.toggle("card-open", view.card !== null);
    const preview = page.kind === "ready" ? (page.preview ?? null) : null;
    const tabCount = page.kind === "ready" ? page.count : undefined;
    const ctxCopy = proContextCopy(proContext, preview, tabCount);
    if (ui.proTitleText) ui.proTitleText.textContent = ctxCopy.title;
    ui.proBody.textContent = ctxCopy.body;
    if (ui.proPreview) {
      ui.proPreview.hidden = !view.card || !ctxCopy.previewLine;
      ui.proPreview.textContent = ctxCopy.previewLine ?? "";
    }
    if (ui.proSuite) ui.proSuite.hidden = Boolean(view.card?.ended);
    ui.proEnded.hidden = !view.card?.notice;
    ui.proEnded.textContent = view.card?.notice ?? "";
    ui.proHint.hidden = !view.card || !paidPageBlocked;
    // After a used-up trial the notice says enough; keep the card short.
    ui.proBody.hidden = Boolean(view.card?.ended);
    if (ui.proFreeNote) ui.proFreeNote.hidden = !view.card?.ended;
    ui.proTrial.hidden = !view.card?.showTrial;
    ui.proHide.hidden = !view.card?.showSwitchToHide;
    // With picks, Switch to Hide first asks what should happen to them.
    const asks = pickTotal(settings) > 0;
    ui.proHide.textContent = asks ? t("switchToHideAsk") : t("switchToHide");
    if (asks) {
      ui.proHide.setAttribute("aria-controls", "hide-confirm");
      ui.proHide.setAttribute("aria-expanded", String(hideConfirmOpen));
    } else {
      ui.proHide.removeAttribute("aria-controls");
      ui.proHide.removeAttribute("aria-expanded");
      hideConfirmOpen = false;
    }
    ui.hideConfirm.hidden = !hideConfirmOpen;
    ui.restoreForm.hidden = !restoreOpen;
    ui.proRestore.setAttribute("aria-expanded", String(restoreOpen));
    if (!restoreOpen) restoreMessage = null;
    ui.restoreError.hidden = restoreMessage === null;
    ui.restoreError.textContent = restoreMessage ?? "";
    ui.restoreInput.setAttribute(
      "aria-invalid",
      String(restoreMessage === INVALID_CODE_TEXT || restoreMessage === VERIFY_UNPAID_TEXT),
    );
    ui.restoreSubmit.disabled = verifying;
    ui.restoreSubmit.textContent = verifying ? t("checking") : t("restore");
  }

  function detectedUiLanguage(): string | undefined {
    try {
      return api.i18n?.getUILanguage?.() ?? doc.defaultView?.navigator?.language;
    } catch {
      return undefined;
    }
  }

  function paintStarters(): void {
    if (!ui.starterCard) return;
    const show = showStarterPacks(settings) && !undo && !starterUndo && !cardOpen;
    ui.starterCard.hidden = !show;
    if (ui.starterLang) {
      ui.starterLang.textContent = t("starterKeepMyLang", starterLanguageLabel(detectedUiLanguage()));
    }
    if (ui.starterUndo && ui.starterUndoText) {
      ui.starterUndo.hidden = !starterUndo || cardOpen;
      ui.starterUndoText.textContent = starterUndo?.text ?? "";
    }
  }

  function paintPresets(): void {
    if (!ui.presetBar || !ui.presetChips || !ui.presetAdd) return;
    const unlocked = settings.onlyShowUnlocked;
    const showBar = settings.presets.length > 0 || pickTotal(settings) > 0;
    ui.presetBar.hidden = !showBar;
    if (ui.presetAddPill) ui.presetAddPill.hidden = unlocked;
    if (ui.presetForm) {
      ui.presetForm.hidden = !presetFormOpen || !unlocked;
      if (!unlocked) presetFormOpen = false;
    }
    if (ui.presetError) {
      ui.presetError.hidden = !presetMessage;
      ui.presetError.textContent = presetMessage ?? "";
    }
    const key =
      `${unlocked}|${settings.activePresetId ?? ""}|` +
      settings.presets
        .map((p) => `${p.id}:${p.name}:${presetMatchesSettings(p, settings) ? 1 : 0}`)
        .join("|");
    if (key === presetsKey) return;
    presetsKey = key;
    ui.presetChips.replaceChildren(
      ...settings.presets.map((preset) => {
        const li = doc.createElement("li");
        const active =
          unlocked && settings.activePresetId === preset.id && presetMatchesSettings(preset, settings);
        li.className = active ? "preset-chip is-active" : "preset-chip";
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "preset-chip-btn";
        btn.textContent = preset.name;
        btn.title = preset.name;
        on(btn, "click", () => {
          if (!loaded) return;
          if (!settings.onlyShowUnlocked) {
            openCard(false, "presets", { patch: applyPresetPatch(preset) });
            return;
          }
          undo = null;
          void write(applyPresetPatch(preset));
          say(t("presetApplied", preset.name));
        });
        const del = doc.createElement("button");
        del.type = "button";
        del.className = "preset-chip-x";
        del.setAttribute("aria-label", t("removePresetLabel", preset.name));
        del.textContent = "×";
        on(del, "click", () => {
          if (!loaded) return;
          const next = removePreset(settings.presets, preset.id, settings.activePresetId);
          void write(next);
          say(t("presetRemoved", preset.name));
        });
        li.append(btn, del);
        return li;
      }),
    );
  }

  function paintLogic(): void {
    if (!ui.logicBar || !ui.logicOr || !ui.logicAnd) return;
    const hasGeo = settings.hiddenCountryCodes.length > 0 || settings.hiddenRegionIds.length > 0;
    const hasLang = settings.hiddenLanguageCodes.length > 0;
    const show = hasGeo && hasLang;
    ui.logicBar.hidden = !show;
    if (!show) return;
    const unlocked = settings.onlyShowUnlocked;
    const activeLogic = effectiveMatchLogic(settings);
    setRadio(ui.logicOr, activeLogic === "or");
    setRadio(ui.logicAnd, activeLogic === "and");
    if (ui.logicAndPill) ui.logicAndPill.hidden = unlocked;
    if (ui.logicPreview) {
      if (page.kind === "ready" && !unlocked && page.preview && page.preview.andCount !== null) {
        ui.logicPreview.hidden = false;
        ui.logicPreview.textContent = t("previewAndShort", [page.count, page.preview.andCount]);
      } else {
        ui.logicPreview.hidden = true;
        ui.logicPreview.textContent = "";
      }
    }
  }

  function paintRules(): void {
    if (!ui.rulesDetails) return;
    const unlocked = settings.onlyShowUnlocked;
    const preview = page.kind === "ready" ? page.preview : undefined;
    if (ui.rulesPill) ui.rulesPill.hidden = unlocked;

    const followingOn = effectiveExemptFollowing(settings);
    const quotesOn = effectiveFilterQuotes(settings);
    const repostsOn = effectiveFilterReposts(settings);
    const inaccurateOn = effectiveFilterInaccurateLocation(settings);
    const mismatchOn = effectiveFilterLocationMismatch(settings);
    const activeSurfaces = unlocked ? settings.enabledSurfaces : ALL_SURFACES;

    if (ui.exemptFollowing) ui.exemptFollowing.setAttribute("aria-checked", String(followingOn));
    if (ui.filterQuotes) ui.filterQuotes.setAttribute("aria-checked", String(quotesOn));
    if (ui.filterReposts) ui.filterReposts.setAttribute("aria-checked", String(repostsOn));
    if (ui.filterInaccurate) ui.filterInaccurate.setAttribute("aria-checked", String(inaccurateOn));
    if (ui.filterMismatch) ui.filterMismatch.setAttribute("aria-checked", String(mismatchOn));

    if (ui.surfacePills) {
      for (const btn of ui.surfacePills.querySelectorAll<HTMLButtonElement>("[data-surface]")) {
        const surface = btn.dataset.surface as FilterSurface;
        btn.setAttribute("aria-pressed", String(activeSurfaces.includes(surface)));
      }
    }

    // Live preview-while-locked counts inside Rules accordion and summary badge.
    const followCount = !followingOn && preview ? preview.followedFiltered : 0;
    if (ui.followPreview) {
      ui.followPreview.hidden = followCount <= 0;
      ui.followPreview.textContent = followCount > 0 ? t("previewHiddenShort", followCount) : "";
    }
    const quoteCount = !unlocked && preview ? preview.quoteFiltered : 0;
    if (ui.quotesPreview) {
      ui.quotesPreview.hidden = quoteCount <= 0;
      ui.quotesPreview.textContent = quoteCount > 0 ? t("previewHiddenShort", quoteCount) : "";
    }
    const repostCount = !unlocked && preview ? preview.repostFiltered : 0;
    if (ui.repostsPreview) {
      ui.repostsPreview.hidden = repostCount <= 0;
      ui.repostsPreview.textContent = repostCount > 0 ? t("previewHiddenShort", repostCount) : "";
    }
    const inaccurateCount = !inaccurateOn && preview ? (preview.inaccurateCount ?? 0) : 0;
    if (ui.inaccuratePreview) {
      ui.inaccuratePreview.hidden = inaccurateCount <= 0;
      ui.inaccuratePreview.textContent = inaccurateCount > 0 ? t("previewHiddenShort", inaccurateCount) : "";
    }
    const mismatchCount = !mismatchOn && preview ? (preview.mismatchCount ?? 0) : 0;
    if (ui.mismatchPreview) {
      ui.mismatchPreview.hidden = mismatchCount <= 0;
      ui.mismatchPreview.textContent = mismatchCount > 0 ? t("previewHiddenShort", mismatchCount) : "";
    }

    if (ui.rulesBadge) {
      if (!unlocked) {
        const flagged = inaccurateCount + mismatchCount;
        ui.rulesBadge.textContent =
          followCount > 0
            ? `· ${t("previewFollowingShort", followCount)}`
            : flagged > 0
              ? `· ${t("previewFlaggedShort", flagged)}`
              : "";
      } else {
        let customCount = 0;
        if (followingOn) customCount += 1;
        if (!quotesOn) customCount += 1;
        if (!repostsOn) customCount += 1;
        if (inaccurateOn) customCount += 1;
        if (mismatchOn) customCount += 1;
        if (activeSurfaces.length < ALL_SURFACES.length) customCount += 1;
        ui.rulesBadge.textContent = customCount > 0 ? `· ${t("rulesActiveCount", customCount)}` : "";
      }
    }

    if (ui.backupImportBox) ui.backupImportBox.hidden = !backupImportOpen;
    if (ui.backupImportToggle) ui.backupImportToggle.setAttribute("aria-expanded", String(backupImportOpen));
    if (ui.backupStatus) {
      ui.backupStatus.hidden = !backupMessage;
      ui.backupStatus.textContent = backupMessage?.text ?? "";
      ui.backupStatus.className = backupMessage?.error ? "error" : "help";
    }
  }

  function paintVerify(): void {
    // While the Restore form is open it shows the result itself.
    const note = restoreOpen
      ? null
      : unlockedShown
        ? VERIFY_UNLOCKED_NOTE
        : verifyNote(verifyState, settings.onlyShowPaid, consentDenied);
    ui.verifyRow.hidden = note === null;
    if (ui.verifyText.textContent !== (note?.text ?? "")) ui.verifyText.textContent = note?.text ?? "";
    ui.verifyRetry.hidden = !note?.retry || storedSessionId === null;
    ui.verifyRetry.disabled = verifying;
    ui.verifyConfirm.hidden = !note?.confirm || storedSessionId === null;
    ui.verifyConfirm.disabled = verifying;
    ui.verifyDismiss.hidden = !note?.dismiss;
  }

  /** A removable chip; `fallback` gets focus when the last chip in its list goes. */
  function chip(label: string, onRemove: () => void, fallback: HTMLElement): HTMLLIElement {
    const li = doc.createElement("li");
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "chip";
    button.dataset.label = label;
    button.setAttribute("aria-label", t("removeLabel", label));
    const name = doc.createElement("span");
    name.className = "chip-name";
    name.textContent = label;
    const cross = doc.createElement("span");
    cross.className = "chip-x";
    cross.setAttribute("aria-hidden", "true");
    cross.textContent = "×";
    button.append(name, cross);
    on(button, "click", () => {
      if (!loaded) return;
      const list = li.parentElement;
      const index = list ? [...list.children].indexOf(li) : -1;
      const hadFocus = doc.activeElement === button;
      onRemove();
      // The chip is gone now; keep keyboard users in the same spot.
      if (hadFocus && list) {
        const rest = list.querySelectorAll<HTMLButtonElement>("button");
        (rest[Math.min(index, rest.length - 1)] ?? fallback).focus();
      }
    });
    li.append(button);
    return li;
  }

  function paintTray(): void {
    const picks = selectedPicks(settings);
    ui.tray.hidden = picks.length === 0 && !undo;
    ui.trayNote.hidden = !undo || picks.length > 0;
    ui.clearAll.hidden = picks.length === 0;
    ui.undoClear.hidden = !undo;
    const key = picks.map((pick) => `${pick.kind}:${pick.id}`).join("|");
    if (key === chipsKey) return;
    chipsKey = key;
    ui.chips.replaceChildren(...picks.map((pick) => chip(pick.label, () => removePick(pick), ui.search)));
  }

  function paintTabs(): void {
    for (const kind of PICK_KINDS) {
      const button = tabButton(kind);
      const selected = kind === tab;
      button.textContent = tabLabel(kind, picksOf(settings, kind).length);
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    ui.panel.setAttribute("aria-labelledby", `tab-${tab}`);
    ui.list.setAttribute("aria-labelledby", `tab-${tab}`);
    const hint = t("searchTab", tabName(tab).toLocaleLowerCase());
    ui.search.placeholder = hint;
    ui.searchLabel.textContent = hint;
  }

  /** Rebuilds and re-sorts the list. Only for load, tab and search changes: never after a toggle. */
  function renderList(): void {
    const kind = tab;
    const rows = visibleOptionRows(catalogRows(kind), picksOf(settings, kind), ui.search.value);
    rendered = new Map();
    const items = rows.map((row) => {
      const li = doc.createElement("li");
      const label = doc.createElement("label");
      label.className = "row";
      const box = doc.createElement("input");
      box.type = "checkbox";
      box.id = `pick-${kind}-${row.id}`;
      box.value = row.id;
      const name = doc.createElement("span");
      name.className = "name";
      name.textContent = row.label;
      label.append(box, name);
      if (row.code) {
        const code = doc.createElement("span");
        code.className = "code";
        code.textContent = row.code;
        label.append(code);
      }
      li.append(label);
      on(box, "change", () => togglePick(kind, row.id, box.checked));
      rendered.set(row.id, { li, box });
      return li;
    });
    ui.list.replaceChildren(...items);
    ui.list.scrollTop = 0;
    const query = ui.search.value.trim();
    ui.empty.hidden = items.length > 0;
    ui.empty.textContent = items.length > 0 ? "" : t("noMatch", query);
    paintRows();
  }

  /** Updates ticks in place, so focus and row order stay put. */
  function paintRows(): void {
    const picked = new Set(picksOf(settings, tab));
    for (const [id, { li, box }] of rendered) {
      const ticked = picked.has(id);
      box.checked = ticked;
      li.classList.toggle("is-on", ticked);
    }
  }

  function paintAccounts(): void {
    const handles = settings.allowedHandles;
    ui.accountsCount.textContent = handles.length > 0 ? `· ${handles.length}` : "";
    if (ui.accountsFollowHint) {
      const followCount =
        !settings.onlyShowUnlocked && page.kind === "ready" ? (page.preview?.followedFiltered ?? 0) : 0;
      ui.accountsFollowHint.hidden = followCount <= 0;
      if (followCount > 0) {
        ui.accountsFollowHint.textContent =
          followCount === 1 ? t("accountsFollowHintOne") : t("accountsFollowHintMany", followCount);
      }
    }
    const key = handles.join("|");
    if (key === handlesKey) return;
    handlesKey = key;
    ui.handles.hidden = handles.length === 0;
    ui.handles.replaceChildren(
      ...handles.map((handle) =>
        chip(
          `@${handle}`,
          () => {
            void updateList("allowedHandles", (list) => removeHandle(list, handle));
            say(t("handleRemoved", handle));
          },
          ui.handleInput,
        ),
      ),
    );
  }

  let sayTimer: ReturnType<typeof setTimeout> | undefined;

  function say(text: string): void {
    clearTimeout(sayTimer);
    // A live region is only read out when its text changes, so a repeat is cleared first.
    if (ui.announce.textContent !== text) {
      ui.announce.textContent = text;
      return;
    }
    ui.announce.textContent = "";
    sayTimer = setTimeout(() => {
      if (!disposed) ui.announce.textContent = text;
    }, 100);
  }

  // --- actions -------------------------------------------------------------

  function togglePick(kind: PickKind, id: string, ticked: boolean): void {
    if (!loaded) return;
    undo = null;
    starterUndo = null;
    void updateList(PICK_FIELD[kind], (list) => toggleCode(list, id, ticked));
  }

  function removePick(pick: Pick): void {
    undo = null;
    starterUndo = null;
    void updateList(PICK_FIELD[pick.kind], (list) => toggleCode(list, pick.id, false));
  }

  const RESTORE_TEXT: Record<Exclude<VerifyStatus, "paid">, string> = {
    retry: VERIFY_RETRY_TEXT,
    limit: VERIFY_LIMIT_TEXT,
    unpaid: VERIFY_UNPAID_TEXT,
    consent: VERIFY_CONSENT_TEXT,
  };

  /**
   * Runs send once the purchase code may leave the device. On Firefox that needs the
   * data-collection permission: already granted users go straight on, everyone else gets
   * the browser prompt. Must be called synchronously from a click so the prompt can show.
   */
  function withConsent(send: () => void, denied: () => void): void {
    if (!firefox || consentGranted === true) {
      send();
      return;
    }
    void requestPurchaseConsent(api.permissions, firefox).then((granted) => {
      if (disposed) return;
      consentGranted = granted;
      if (granted) send();
      else denied();
    });
  }

  /** Asks the background script to check a purchase; unlocks only on its "paid". */
  async function verify(sessionId: string, fromRestore: boolean): Promise<void> {
    verifying = true;
    consentDenied = false;
    storedSessionId = sessionId;
    if (fromRestore) restoreMessage = t("checkingPurchase");
    else verifyState = "checking";
    paint();
    let status: VerifyStatus = "retry";
    try {
      const send = api.runtime?.sendMessage;
      if (typeof send === "function") {
        status = verifyStatusOf(await send.call(api.runtime, { type: VERIFY_MESSAGE, sessionId }));
      }
    } catch {
      status = "retry";
    }
    verifying = false;
    if (disposed) return;
    if (status === "paid") {
      // The background script stored the unlock; show it now rather than wait for the echo.
      apply({ onlyShowPaid: true });
      verifyState = null;
      cardOpen = false;
      restoreOpen = false;
      restoreMessage = null;
      ui.restoreInput.value = "";
      // The card that held Restore just closed; say so where it was, until dismissed.
      unlockedShown = true;
      if (settings.filterMode === "only" || pickTotal(settings) === 0) {
        void write({ filterMode: "only" });
      }
      say(VERIFY_UNLOCKED_TEXT);
      ui.modeOnly.focus();
      return;
    }
    // The permission was taken back after the popup read it.
    if (status === "consent") consentGranted = false;
    verifyState = status;
    if (fromRestore) restoreMessage = RESTORE_TEXT[status];
    paint();
    say(RESTORE_TEXT[status]);
  }

  function openCheckout(): void {
    void Promise.resolve(api.tabs.create({ url: STRIPE_PAYMENT_LINK })).catch(() => undefined);
  }

  /** The checked mode radio: the one keyboard focus belongs on in the radio group. */
  function checkedMode(): HTMLButtonElement {
    return settings.filterMode === "only" ? ui.modeOnly : ui.modeHide;
  }

  /**
   * After an action hid the control that had focus (or focus fell back to <body>), put
   * keyboard users on the checked mode radio instead of the top of the page. Leaves focus
   * alone when the user already moved it somewhere else.
   */
  function refocusAfter(used: HTMLElement): void {
    const active = doc.activeElement;
    if (active !== used && active !== doc.body && active !== null) return;
    if (active === used && !used.closest("[hidden]")) return;
    checkedMode().focus();
  }

  function currentPicks(): Record<PickField, string[]> {
    return {
      hiddenCountryCodes: [...settings.hiddenCountryCodes],
      hiddenLanguageCodes: [...settings.hiddenLanguageCodes],
      hiddenRegionIds: [...settings.hiddenRegionIds],
    };
  }

  function openCard(
    confirmHide = false,
    context: ProContext = "focus",
    pending: { patch?: Raw; openPresetForm?: boolean } | null = null,
  ): void {
    cardOpen = true;
    proContext = context;
    pendingProAction = pending;
    restoreOpen = false;
    hideConfirmOpen = confirmHide;
    paint();
    ui.proCard.scrollIntoView?.({ block: "nearest" });
    (confirmHide ? ui.hideKeep : ui.proTitle).focus();
  }

  /** Only show is selected but locked: nothing is filtered until the user unlocks or switches. */
  function stuckInOnly(): boolean {
    return settings.filterMode === "only" && !settings.onlyShowUnlocked;
  }

  /**
   * Leaves a locked Only show for Hide. Keeping the picks turns them from "show only these"
   * into "hide these", so that is the user's explicit choice; clearing them can be undone.
   */
  function switchToHide(clearPicks: boolean): void {
    cardOpen = false;
    restoreOpen = false;
    hideConfirmOpen = false;
    if (clearPicks) {
      // Undo returns the whole earlier state. Without the mode it would turn the picks into
      // a hide-list, which is the choice the user just turned down.
      undo = { ...currentPicks(), filterMode: settings.filterMode };
      void write({ filterMode: "hide", ...Object.fromEntries(PICK_FIELDS.map((field) => [field, []])) });
      ui.undoClear.focus();
    } else {
      void write({ filterMode: "hide" });
      ui.modeHide.focus();
    }
  }

  function chooseMode(mode: FilterMode): void {
    if (!loaded) return;
    if (mode === "only" && !settings.onlyShowUnlocked) {
      openCard();
      return;
    }
    // An allow-list never turns into a hide-list without the user saying so.
    if (mode === "hide" && stuckInOnly() && pickTotal(settings) > 0) {
      openCard(true);
      return;
    }
    cardOpen = false;
    restoreOpen = false;
    if (settings.filterMode === mode) paint();
    else void write({ filterMode: mode });
  }

  function selectTab(kind: PickKind, focus: boolean): void {
    if (!loaded) return;
    if (kind !== tab) {
      tab = kind;
      paintTabs();
      renderList();
    }
    if (focus) tabButton(kind).focus();
  }

  async function refreshPage(): Promise<void> {
    const next = await probePage(tabApi);
    if (disposed) return;
    if (page.kind === "reloading" && next.kind !== "ready" && now() < reloadUntil) return;
    page = next;
    if (rateMoment === null && next.kind !== "checking") rateMoment = next.kind === "ready" && next.count > 0;
    derive();
    paint();
  }

  // --- wiring --------------------------------------------------------------

  ui.proBody.textContent = FOCUS_BODY;
  ui.proPrice.textContent = priceLine();
  ui.proPay.textContent = unlockLabel();
  ui.trialBuy.textContent = unlockLabel();
  ui.proTrial.textContent = trialButtonLabel();

  const feedbackAnchor = doc.getElementById("feedback-link") as HTMLAnchorElement | null;
  if (feedbackAnchor) {
    let manifestVersion = "";
    try {
      manifestVersion = api.runtime?.getManifest?.().version ?? "";
    } catch {
      manifestVersion = "";
    }
    const langTag = uiLang(api.i18n?.getUILanguage?.() ?? doc.defaultView?.navigator.language);
    feedbackAnchor.href = firefox ? feedbackUrl(null, null) : feedbackUrl(manifestVersion, langTag);
  }
  const footerSiblings = doc.getElementById("footer-siblings");
  if (footerSiblings) {
    const links = siblingLinks(firefox);
    if (links.length > 0) {
      const nodes: Array<Node | string> = [doc.createTextNode(`${t("moreFromMaker")}: `)];
      links.forEach((link, i) => {
        if (i > 0) nodes.push(doc.createTextNode(" "));
        const a = doc.createElement("a");
        a.href = link.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.title = link.title;
        a.textContent = link.name;
        nodes.push(a);
      });
      footerSiblings.replaceChildren(...nodes);
      footerSiblings.hidden = false;
    } else {
      footerSiblings.hidden = true;
    }
  }

  on(ui.enabled, "click", () => {
    if (loaded) void write({ enabled: !settings.enabled });
  });
  on(ui.markOnly, "click", () => {
    if (loaded) void write({ markOnly: !settings.markOnly });
  });

  on(ui.modeHide, "click", () => chooseMode("hide"));
  on(ui.modeOnly, "click", () => chooseMode("only"));
  on(ui.modeGroup, "keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const target = doc.activeElement === ui.modeOnly ? ui.modeHide : ui.modeOnly;
    target.focus();
    chooseMode(target === ui.modeOnly ? "only" : "hide");
  });

  on(ui.proPay, "click", openCheckout);
  on(ui.trialBuy, "click", openCheckout);
  on(ui.proExpand, "click", () => {
    if (loaded) openCard();
  });
  on(ui.proClose, "click", () => {
    cardOpen = false;
    restoreOpen = false;
    hideConfirmOpen = false;
    paint();
    // A stuck card folds back into its one-line reminder; any other card goes back to the mode switch.
    (ui.proExpand.hidden ? checkedMode() : ui.proExpand).focus();
  });
  on(ui.proTrial, "click", () => {
    if (!loaded) return;
    const context = proContext;
    const pending = pendingProAction;
    const extraPatch = context === "focus" ? { filterMode: "only" } : (pending?.patch ?? {});
    const keys = ["trialStartedAt", ...Object.keys(extraPatch)];
    void enqueue(keys, async () => {
      const fresh = await readFresh(["trialStartedAt"]);
      // A trial started in another popup or window is never restarted.
      if (parseSettings(fresh, now()).trialStartedAt !== null) {
        apply(fresh);
        paint();
        refocusAfter(ui.proTrial);
        return;
      }
      const items: Raw = { trialStartedAt: now(), ...extraPatch };
      cardOpen = false;
      pendingProAction = null;
      if (pending?.openPresetForm) {
        presetFormOpen = true;
        presetMessage = null;
      }
      apply(items);
      paint();
      if (pending?.openPresetForm && ui.presetInput) ui.presetInput.focus();
      else refocusAfter(ui.proTrial);
      say(context === "focus" ? t("trialStarted") : t("proTrialStarted"));
      await api.storage.local.set(items);
    });
  });
  on(ui.proHide, "click", () => {
    if (!loaded) return;
    if (pickTotal(settings) === 0) {
      switchToHide(false);
      return;
    }
    hideConfirmOpen = !hideConfirmOpen;
    restoreOpen = false;
    paint();
    if (hideConfirmOpen) ui.hideKeep.focus();
  });
  on(ui.hideKeep, "click", () => {
    if (loaded) switchToHide(false);
  });
  on(ui.hideClear, "click", () => {
    if (loaded) switchToHide(true);
  });
  on(ui.hideCancel, "click", () => {
    hideConfirmOpen = false;
    paint();
    ui.proHide.focus();
  });
  on(ui.proRestore, "click", () => {
    restoreOpen = !restoreOpen;
    hideConfirmOpen = false;
    restoreMessage = null;
    if (restoreOpen && !ui.restoreInput.value && storedSessionId) ui.restoreInput.value = storedSessionId;
    paint();
    if (restoreOpen) ui.restoreInput.focus();
  });
  on(ui.restoreInput, "input", () => {
    if (restoreMessage === null || verifying) return;
    restoreMessage = null;
    paint();
  });
  // The pasted purchase code is checked by the tamis-verify Worker, through the background script.
  on(ui.restoreForm, "submit", (event) => {
    event.preventDefault();
    if (!loaded || verifying) return;
    const sessionId = parseSessionInput(ui.restoreInput.value);
    if (!sessionId) {
      restoreMessage = INVALID_CODE_TEXT;
      paint();
      say(restoreMessage);
      return;
    }
    if (firefox && consentGranted !== true) {
      storedSessionId = sessionId;
      void Promise.resolve(
        api.storage.local.set({ [SESSION_KEY]: sessionId, [VERIFY_STATE_KEY]: "consent" }),
      ).catch(() => undefined);
    }
    withConsent(
      () => void verify(sessionId, true),
      () => {
        restoreMessage = VERIFY_DENIED_TEXT;
        paint();
        say(VERIFY_DENIED_TEXT);
      },
    );
  });
  const confirmStored = () => {
    const sessionId = storedSessionId;
    if (!loaded || !sessionId || verifying) return;
    if (firefox && consentGranted !== true) {
      void Promise.resolve(
        api.storage.local.set({ [SESSION_KEY]: sessionId, [VERIFY_STATE_KEY]: "consent" }),
      ).catch(() => undefined);
    }
    withConsent(
      () => void verify(sessionId, false),
      () => {
        consentDenied = true;
        verifyState = "consent";
        paint();
        say(VERIFY_DENIED_TEXT);
      },
    );
  };
  on(ui.verifyRetry, "click", confirmStored);
  on(ui.verifyConfirm, "click", confirmStored);
  on(ui.verifyDismiss, "click", () => {
    verifyState = null;
    unlockedShown = false;
    paint();
    checkedMode().focus();
    void Promise.resolve(api.storage.local.remove([VERIFY_STATE_KEY])).catch(() => undefined);
  });
  // Dev builds only. The compile-time constant lets esbuild drop this whole block from
  // production, so neither the button nor its handler ships to the stores.
  if (!__XCB_PROD__ && !prod) {
    const proTest = doc.createElement("button");
    proTest.type = "button";
    proTest.id = "pro-test";
    proTest.className = "btn btn-ghost";
    proTest.textContent = "Test unlock";
    ui.proActions.append(proTest);
    on(proTest, "click", () => {
      if (!loaded) return;
      cardOpen = false;
      void write({ onlyShowPaid: true, filterMode: "only" });
    });
  }

  // --- Free 1-Click Starter Packs (empty state) ----------------------------

  function applyStarter(patch: Raw, appliedText: string): void {
    if (!loaded) return;
    starterUndo = {
      prev: {
        ...currentPicks(),
        filterMode: settings.filterMode,
        markOnly: settings.markOnly,
      },
      text: appliedText,
    };
    undo = null;
    void write(patch);
    renderList();
    say(appliedText);
    ui.starterUndoBtn?.focus();
  }

  if (ui.starterLang) {
    on(ui.starterLang, "click", () => {
      applyStarter(keepOnlyMyLanguagePatch(detectedUiLanguage()), t("starterAppliedLang"));
    });
  }
  if (ui.starterHighlight) {
    on(ui.starterHighlight, "click", () => {
      applyStarter(previewHighlightPatch(), t("starterAppliedHighlight"));
    });
  }
  if (ui.starterUndoBtn) {
    on(ui.starterUndoBtn, "click", () => {
      if (!loaded || !starterUndo) return;
      const restore = starterUndo.prev;
      starterUndo = null;
      void write(restore);
      renderList();
      say(t("starterUndone"));
      ui.search.focus();
    });
  }

  // --- Presets, compound AND, rules & local JSON backup --------------------

  if (ui.presetAdd) {
    on(ui.presetAdd, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "presets", { openPresetForm: true });
        return;
      }
      presetFormOpen = !presetFormOpen;
      presetMessage = null;
      paint();
      if (presetFormOpen && ui.presetInput) {
        ui.presetInput.value = "";
        ui.presetInput.focus();
      }
    });
  }
  if (ui.presetCancel) {
    on(ui.presetCancel, "click", () => {
      presetFormOpen = false;
      presetMessage = null;
      paint();
      ui.presetAdd?.focus();
    });
  }
  if (ui.presetForm && ui.presetInput) {
    on(ui.presetForm, "submit", (event) => {
      event.preventDefault();
      if (!loaded || !settings.onlyShowUnlocked) return;
      const result = savePreset(settings, ui.presetInput!.value, now());
      if (!result.ok) {
        presetMessage = result.error;
        paint();
        say(result.error);
        return;
      }
      presetFormOpen = false;
      presetMessage = null;
      ui.presetInput!.value = "";
      void write({ presets: result.presets, activePresetId: result.preset.id });
      say(t("presetSaved", result.preset.name));
    });
  }

  function chooseLogic(next: MatchLogic): void {
    if (!loaded) return;
    if (next === "and" && !settings.onlyShowUnlocked) {
      openCard(false, "and", { patch: { matchLogic: "and" } });
      return;
    }
    if (settings.matchLogic !== next) void write({ matchLogic: next });
  }
  if (ui.logicOr) on(ui.logicOr, "click", () => chooseLogic("or"));
  if (ui.logicAnd) on(ui.logicAnd, "click", () => chooseLogic("and"));
  if (ui.logicGroup) {
    on(ui.logicGroup, "keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const target = doc.activeElement === ui.logicAnd ? ui.logicOr : ui.logicAnd;
      target?.focus();
      chooseLogic(target === ui.logicAnd ? "and" : "or");
    });
  }

  if (ui.rulesDetails && ui.accountsDetails) {
    ui.rulesDetails.addEventListener(
      "toggle",
      () => {
        if (ui.rulesDetails?.open && ui.accountsDetails?.open) ui.accountsDetails.open = false;
      },
      { signal: events.signal },
    );
    ui.accountsDetails.addEventListener(
      "toggle",
      () => {
        if (ui.accountsDetails?.open && ui.rulesDetails?.open) ui.rulesDetails.open = false;
      },
      { signal: events.signal },
    );
  }

  if (ui.exemptFollowing) {
    on(ui.exemptFollowing, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "rules", { patch: { exemptFollowing: true } });
        return;
      }
      void write({ exemptFollowing: !settings.exemptFollowing });
    });
  }
  if (ui.accountsFollowHint) {
    on(ui.accountsFollowHint, "click", () => {
      if (!loaded) return;
      openCard(false, "rules", { patch: { exemptFollowing: true } });
    });
  }
  if (ui.filterQuotes) {
    on(ui.filterQuotes, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "rules", { patch: { filterQuotes: false } });
        return;
      }
      void write({ filterQuotes: !settings.filterQuotes });
    });
  }
  if (ui.filterReposts) {
    on(ui.filterReposts, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "rules", { patch: { filterReposts: false } });
        return;
      }
      void write({ filterReposts: !settings.filterReposts });
    });
  }
  if (ui.filterInaccurate) {
    on(ui.filterInaccurate, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "inaccurate", { patch: { filterInaccurateLocation: true } });
        return;
      }
      void write({ filterInaccurateLocation: !settings.filterInaccurateLocation });
    });
  }
  if (ui.filterMismatch) {
    on(ui.filterMismatch, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "mismatch", { patch: { filterLocationMismatch: true } });
        return;
      }
      void write({ filterLocationMismatch: !settings.filterLocationMismatch });
    });
  }
  if (ui.surfacePills) {
    on(ui.surfacePills, "click", (event) => {
      if (!loaded) return;
      const target = (event.target as Element | null)?.closest<HTMLButtonElement>("[data-surface]");
      const surface = target?.dataset.surface as FilterSurface | undefined;
      if (!surface || !ALL_SURFACES.includes(surface)) return;
      const current = settings.onlyShowUnlocked ? settings.enabledSurfaces : [...ALL_SURFACES];
      const next = current.includes(surface)
        ? current.filter((item) => item !== surface)
        : ALL_SURFACES.filter((item) => item === surface || current.includes(item));
      if (!settings.onlyShowUnlocked) {
        openCard(false, "rules", { patch: { enabledSurfaces: next } });
        return;
      }
      void write({ enabledSurfaces: next });
    });
  }

  function applyImportedJson(text: string): void {
    const parsed = parseSettingsBackup(text);
    if (!parsed) {
      backupMessage = { text: t("backupInvalid"), error: true };
      paint();
      say(backupMessage.text);
      return;
    }
    backupImportOpen = false;
    backupMessage = { text: t("backupImported"), error: false };
    if (ui.backupPaste) ui.backupPaste.value = "";
    undo = null;
    void write(parsed);
    renderList();
    say(backupMessage.text);
  }

  if (ui.backupExport) {
    on(ui.backupExport, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "presets");
        return;
      }
      const json = JSON.stringify(exportSettingsBackup(settings), null, 2);
      try {
        const blob = new Blob([json], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = doc.createElement("a");
        link.href = url;
        link.download = "tamis-settings.json";
        doc.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        backupMessage = { text: t("backupExported"), error: false };
        paint();
        say(backupMessage.text);
      } catch {
        backupMessage = { text: t("backupInvalid"), error: true };
        paint();
      }
    });
  }
  if (ui.backupCopy) {
    on(ui.backupCopy, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "presets");
        return;
      }
      const json = JSON.stringify(exportSettingsBackup(settings), null, 2);
      void Promise.resolve(doc.defaultView?.navigator?.clipboard?.writeText?.(json)).then(
        () => {
          if (disposed) return;
          backupMessage = { text: t("backupCopied"), error: false };
          paint();
          say(backupMessage.text);
        },
        () => undefined,
      );
    });
  }
  if (ui.backupImportToggle) {
    on(ui.backupImportToggle, "click", () => {
      if (!loaded) return;
      if (!settings.onlyShowUnlocked) {
        openCard(false, "presets");
        return;
      }
      backupImportOpen = !backupImportOpen;
      backupMessage = null;
      paint();
      if (backupImportOpen) ui.backupPaste?.focus();
    });
  }
  if (ui.backupChoose && ui.backupFile) {
    on(ui.backupChoose, "click", () => ui.backupFile?.click());
    on(ui.backupFile, "change", () => {
      const file = ui.backupFile?.files?.[0];
      if (!file) return;
      void file.text().then(
        (text) => {
          if (!disposed) applyImportedJson(text);
        },
        () => undefined,
      );
      ui.backupFile!.value = "";
    });
  }
  if (ui.backupApply && ui.backupPaste) {
    on(ui.backupApply, "click", () => {
      if (!loaded || !settings.onlyShowUnlocked) return;
      applyImportedJson(ui.backupPaste!.value);
    });
  }

  on(ui.clearAll, "click", () => {
    if (!loaded) return;
    starterUndo = null;
    undo = currentPicks();
    void write(Object.fromEntries(PICK_FIELDS.map((field) => [field, []])));
    ui.undoClear.focus();
  });
  on(ui.undoClear, "click", () => {
    if (!loaded || !undo) return;
    const items = undo;
    undo = null;
    void write({ ...items });
    (ui.clearAll.hidden ? ui.search : ui.clearAll).focus();
  });

  for (const kind of PICK_KINDS) on(tabButton(kind), "click", () => selectTab(kind, false));
  on(ui.tabs, "keydown", (event) => {
    const index = PICK_KINDS.indexOf(tab);
    const last = PICK_KINDS.length - 1;
    const next: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    if (!(event.key in next)) return;
    event.preventDefault();
    selectTab(PICK_KINDS[next[event.key]], true);
  });
  on(ui.search, "input", () => {
    if (loaded) renderList();
  });

  on(ui.handleForm, "submit", (event) => {
    event.preventDefault();
    if (!loaded) return;
    const result = addHandle(settings.allowedHandles, ui.handleInput.value);
    ui.handleError.hidden = result.ok;
    ui.handleError.textContent = result.ok ? "" : result.error;
    ui.handleInput.setAttribute("aria-invalid", String(!result.ok));
    if (!result.ok) {
      // A changed aria-describedby is not read out on a focused field, so say it.
      say(result.error);
      return;
    }
    ui.handleInput.value = "";
    void updateList("allowedHandles", (list) => (list.includes(result.handle) ? [...list] : [...list, result.handle]));
    say(t("handleAdded", result.handle));
  });
  on(ui.handleInput, "input", () => {
    if (ui.handleError.hidden) return;
    ui.handleError.hidden = true;
    ui.handleError.textContent = "";
    ui.handleInput.setAttribute("aria-invalid", "false");
  });

  on(ui.pageAction, "click", () => {
    const action = ui.pageAction.dataset.action;
    if (action === "allow") {
      const permissions = api.permissions;
      if (typeof permissions?.request !== "function") return;
      // Called straight from the click: browsers only show the prompt for a user gesture.
      void Promise.resolve(permissions.request({ origins: [...X_ORIGINS] })).then(
        (granted) => {
          if (granted) void refreshPage().then(() => refocusAfter(ui.pageAction));
        },
        () => undefined,
      );
      return;
    }
    if (action === "reload" && page.kind === "no-answer") {
      const { tabId } = page;
      page = { kind: "reloading", tabId };
      reloadUntil = now() + RELOAD_GRACE_MS;
      paint();
      refocusAfter(ui.pageAction);
      // The page note is not a live region, so say it.
      say(t("noteReloading"));
      void Promise.resolve(api.tabs.reload(tabId)).catch(() => undefined);
    }
  });

  function readVerify(): Promise<void> {
    return Promise.resolve(api.storage.local.get([...VERIFY_KEYS])).then(
      (stored) => {
        if (disposed) return;
        const id = stored[SESSION_KEY];
        storedSessionId = parseSessionInput(typeof id === "string" ? id : "");
        // This popup's own check is still running: its answer decides what to show.
        if (!verifying) verifyState = verifyStateFromUnknown(stored[VERIFY_STATE_KEY]);
        paint();
      },
      () => undefined,
    );
  }

  api.storage.local.onChanged.addListener((changes) => {
    if (disposed) return;
    if (VERIFY_KEYS.some((key) => key in changes)) void readVerify();
    if (!SETTINGS_KEYS.some((key) => key in changes)) return;
    if (loaded) requestResync();
    else changedEarly = true;
  });

  const load = Promise.resolve(api.storage.local.get([...SETTINGS_KEYS])).then(
    (stored) => {
      if (disposed) return;
      const initial: Raw = {};
      for (const key of SETTINGS_KEYS) if (stored[key] !== undefined) initial[key] = stored[key];
      raw = initial;
      derive();
      loaded = true;
      for (const control of doc.querySelectorAll<HTMLButtonElement | HTMLInputElement>("[data-needs-load]")) {
        control.disabled = false;
      }
      doc.body.removeAttribute("aria-busy");
      paintTabs();
      renderList();
      paint();
      // A change can land between our read and its answer; read once more to be sure.
      if (changedEarly) requestResync();
    },
    () => {
      if (disposed) return;
      ui.status.textContent = t("readFailed");
      doc.body.removeAttribute("aria-busy");
    },
  );

  // Trial recap: read once; it only changes while the trial runs, never while the card shows it.
  void Promise.resolve(api.storage.local.get([FOCUS_TRIAL_KEY])).then(
    (stored) => {
      if (disposed) return;
      focusDays = parseFocusDays(stored?.[FOCUS_TRIAL_KEY]).length;
      if (focusDays > 0 && loaded) paint();
    },
    () => undefined,
  );

  rateCard = mountRateCard({
    api,
    doc,
    now,
    signal: events.signal,
    blocked: rateCardBlocked,
    refocus: () => checkedMode().focus(),
    firefox,
  });

  const consentRead = hasPurchaseConsent(api.permissions, firefox).then((granted) => {
    consentGranted = granted;
  });

  const verifyRead = readVerify();
  const probed = refreshPage().catch(() => undefined);
  const paidPageChecked = paidPageAllowed(api).then((allowed) => {
    if (disposed || allowed) return;
    paidPageBlocked = true;
    paint();
  });

  const timer =
    pollMs > 0
      ? setInterval(() => {
          if (page.kind === "ready" || page.kind === "no-answer" || page.kind === "reloading") {
            void refreshPage().catch(() => undefined);
          }
        }, pollMs)
      : undefined;

  return {
    ready: Promise.all([load, probed, paidPageChecked, verifyRead, consentRead, rateCard.ready]).then(() => undefined),
    dispose: () => {
      disposed = true;
      events.abort();
      if (timer !== undefined) clearInterval(timer);
      clearTimeout(sayTimer);
    },
  };
}
