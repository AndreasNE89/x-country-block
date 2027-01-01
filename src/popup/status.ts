import { t } from "../shared/i18n.ts";
import type { TabPreview } from "../shared/messages.ts";
import {
  effectiveFilterInaccurateLocation,
  effectiveFilterLocationMismatch,
  filteringActive,
  hasStandaloneIntegrityFilter,
} from "../shared/settings.ts";
import type { Settings } from "../shared/types.ts";
import { pickTotal, selectedPicks, summarizeNames } from "./picks.ts";

/** What the popup knows about the active browser tab. */
export type PageState =
  | { kind: "checking" }
  | { kind: "no-access" }
  | { kind: "not-x" }
  | { kind: "no-answer"; tabId: number }
  | { kind: "reloading"; tabId: number }
  | { kind: "ready"; tabId: number; count: number; preview?: TabPreview };

/** The status sentence: a lead, then the picked names (shown in bold). */
export type StatusSummary = { lead: string; names: string };

export type PageNote = { text: string; action: "reload" | "allow" | null };

export function statusSummary(settings: Settings): StatusSummary {
  if (!settings.enabled) return { lead: t("statusPaused"), names: "" };
  if (settings.filterMode === "only" && !settings.onlyShowUnlocked) {
    return {
      lead: settings.trialExpired
        ? t("statusTrialEnded")
        : t("statusFocusLocked"),
      names: "",
    };
  }
  const names = summarizeNames(selectedPicks(settings).map((pick) => pick.label));
  if (!names) {
    const integrityNames: string[] = [];
    if (effectiveFilterInaccurateLocation(settings)) integrityNames.push(t("statusInaccurate"));
    if (effectiveFilterLocationMismatch(settings)) integrityNames.push(t("statusMismatch"));
    if (integrityNames.length === 0) return { lead: t("statusNothingTicked"), names: "" };
    const joined = integrityNames.join(", ");
    if (settings.markOnly) return { lead: t("statusHighlightingFor"), names: joined };
    if (settings.filterMode === "only") return { lead: t("statusSettingAside"), names: joined };
    return { lead: t("statusHiding"), names: joined };
  }
  if (settings.filterMode === "only") {
    return { lead: settings.markOnly ? t("statusHighlightOutside") : t("statusShowingOnly"), names };
  }
  return { lead: settings.markOnly ? t("statusHighlightingFor") : t("statusHiding"), names };
}

export function statusText(summary: StatusSummary): string {
  return summary.names ? `${summary.lead} ${summary.names}` : summary.lead;
}

/** "14 on this tab" / "38 set aside"; null when there is no honest number to show. */
export function countText(settings: Settings, page: PageState): string | null {
  if (page.kind !== "ready") return null;
  if (!filteringActive(settings) || (pickTotal(settings) === 0 && !hasStandaloneIntegrityFilter(settings))) return null;
  if (settings.filterMode === "only" && !settings.markOnly) return t("countSetAside", page.count);
  return t("countOnTab", page.count);
}

export function pageNote(page: PageState): PageNote | null {
  switch (page.kind) {
    case "no-access":
      return { text: t("noteNeedsAccess"), action: "allow" };
    case "not-x":
      return { text: t("noteOpenX"), action: null };
    case "no-answer":
      // No answer means no Tamis in this tab yet (fresh install, access just granted) or an
      // older one still running after an update. The wording holds in all three cases.
      return { text: t("noteReloadTab"), action: "reload" };
    case "reloading":
      return { text: t("noteReloading"), action: null };
    case "checking":
    case "ready":
      return null;
    default: {
      const _never: never = page;
      return _never;
    }
  }
}

export function highlightHelp(settings: Settings): string {
  return settings.filterMode === "only" && settings.onlyShowUnlocked
    ? t("helpOutlineRest")
    : t("helpOutlineMatches");
}
