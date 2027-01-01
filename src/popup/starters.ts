import { languageName, normalizeLang } from "../shared/languages.ts";
import { effectiveFilterInaccurateLocation, effectiveFilterLocationMismatch } from "../shared/settings.ts";
import type { Settings } from "../shared/types.ts";
import { pickTotal } from "./picks.ts";

/** Highest-volume X languages for the free 1-click "Keep only my language" starter pack. */
export const STARTER_MAJOR_LANGUAGES: readonly string[] = [
  "en",
  "ja",
  "es",
  "pt",
  "ar",
  "fr",
  "tr",
  "ko",
  "id",
  "hi",
  "de",
  "ru",
  "it",
  "zh",
  "th",
  "fa",
  "pl",
  "nl",
  "vi",
  "ur",
];

/** Broad, neutral global regions for the free 1-click "Preview with Highlight" starter pack. */
export const STARTER_HIGHLIGHT_REGIONS: readonly string[] = ["EUROPE", "NORTH_AMERICA", "ASIA"];

/** Resolve browser UI language to a canonical starter language, falling back to English. */
export function preferredStarterLanguage(uiLang: string | undefined): string {
  const raw = (uiLang ?? "").trim();
  if (!raw) return "en";
  const canonical = normalizeLang(raw) ?? normalizeLang(raw.split(/[-_]/)[0] ?? "");
  if (canonical && STARTER_MAJOR_LANGUAGES.includes(canonical)) return canonical;
  return "en";
}

export function starterLanguageLabel(uiLang: string | undefined): string {
  return languageName(preferredStarterLanguage(uiLang));
}

/** 100% free Hide-mode patch hiding all other major X languages while keeping the user's language. */
export function keepOnlyMyLanguagePatch(uiLang: string | undefined): Record<string, unknown> {
  const keep = preferredStarterLanguage(uiLang);
  return {
    filterMode: "hide",
    markOnly: false,
    hiddenCountryCodes: [],
    hiddenRegionIds: [],
    hiddenLanguageCodes: STARTER_MAJOR_LANGUAGES.filter((code) => code !== keep),
  };
}

/** 100% free Highlight-mode patch letting first-time users preview Tamis match notes without hiding anything. */
export function previewHighlightPatch(): Record<string, unknown> {
  return {
    filterMode: "hide",
    markOnly: true,
    hiddenCountryCodes: [],
    hiddenLanguageCodes: [],
    hiddenRegionIds: [...STARTER_HIGHLIGHT_REGIONS],
  };
}

/** Empty-state Starter Packs show only when no picks and neither standalone F3b rule are active. */
export function showStarterPacks(settings: Settings): boolean {
  return (
    pickTotal(settings) === 0 &&
    !effectiveFilterInaccurateLocation(settings) &&
    !effectiveFilterLocationMismatch(settings)
  );
}
