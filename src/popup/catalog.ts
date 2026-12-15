import { COUNTRY_ALIASES, COUNTRY_ISO3, COUNTRY_NAMES } from "../shared/countries.ts";
import { LANGUAGE_ALIASES, LANGUAGES, languageName, normalizeLang, X_LANGUAGE_CODES } from "../shared/languages.ts";
import { REGIONS, regionName } from "../shared/regions.ts";
import { t, uiLanguage } from "../shared/i18n.ts";
import { foldSearch, type SearchRow } from "./search.ts";

// Display names follow the browser's language: countries and languages through
// Intl.DisplayNames (built into every supported browser, no data shipped), regions through the
// message catalogue. Search matches the local name AND the English one, so typing either works.
// English stays exactly as the tables spell it.
const lang = uiLanguage();
const english = /^en\b/i.test(lang);

function displayNames(type: "region" | "language"): Intl.DisplayNames | null {
  if (english) return null;
  try {
    return new Intl.DisplayNames([lang], { type, fallback: "none" });
  } catch {
    return null;
  }
}
const regionNames = displayNames("region");
const languageNames = displayNames("language");

function local(names: Intl.DisplayNames | null, code: string, englishName: string): string {
  if (!names) return englishName;
  try {
    const name = names.of(code);
    return name && name !== code ? name : englishName;
  } catch {
    return englishName;
  }
}

function localRegion(id: string, englishName: string): string {
  if (english) return englishName;
  const key = `region_${id}`;
  const name = t(key);
  return name && name !== key ? name : englishName;
}

/** Popup tabs, in display order. */
export type PickKind = "languages" | "countries" | "regions";

export const PICK_KINDS: readonly PickKind[] = ["languages", "countries", "regions"];

// Search-only names the shared table does not list yet. Same shape as LANGUAGE_ALIASES;
// once shared/languages.ts has them, these lines can go.
const EXTRA_LANGUAGE_ALIASES: Record<string, string> = {
  castellano: "es",
  putonghua: "zh",
};

// Extra search words not already in REGIONS[].phrases.
const REGION_ALIASES: Record<string, string[]> = {};

function uniqueFolded(values: string[]): string[] {
  return [...new Set(values.map(foldSearch).filter(Boolean))];
}

function countryRows(): SearchRow[] {
  const iso3ByIso2 = new Map<string, string[]>();
  for (const [iso3, iso2] of Object.entries(COUNTRY_ISO3)) {
    iso3ByIso2.set(iso2, [...(iso3ByIso2.get(iso2) ?? []), iso3]);
  }
  const aliasesByIso2 = new Map<string, string[]>();
  for (const [alias, iso2] of Object.entries(COUNTRY_ALIASES)) {
    aliasesByIso2.set(iso2, [...(aliasesByIso2.get(iso2) ?? []), alias]);
  }
  return Object.entries(COUNTRY_NAMES).map(([id, name]) => {
    const label = local(regionNames, id, name);
    return {
      id,
      label,
      code: id,
      codes: uniqueFolded([id, ...(iso3ByIso2.get(id) ?? [])]),
      keys: uniqueFolded([label, name, ...(aliasesByIso2.get(id) ?? [])]),
    };
  });
}

function regionRows(): SearchRow[] {
  return REGIONS.map((region) => {
    const label = localRegion(region.id, region.name);
    return {
      id: region.id,
      label,
      code: "",
      codes: [],
      keys: uniqueFolded([label, region.name, ...region.phrases, ...(REGION_ALIASES[region.id] ?? [])]),
    };
  });
}

// Only languages X actually tags posts with: a pick X never emits could never match.
// Older picks outside this list still show as removable chips in the tray.
// Search keys come from the matcher's own alias table, so the popup finds every name it understands.
function languageRows(): SearchRow[] {
  const aliasesByCode = new Map<string, string[]>();
  for (const [alias, code] of Object.entries({ ...EXTRA_LANGUAGE_ALIASES, ...LANGUAGE_ALIASES })) {
    const target = normalizeLang(code) ?? code;
    aliasesByCode.set(target, [...(aliasesByCode.get(target) ?? []), alias]);
  }
  return LANGUAGES.filter((row) => X_LANGUAGE_CODES.has(row.code)).map((row) => {
    const label = local(languageNames, row.code, row.name);
    return {
      id: row.code,
      label,
      code: row.code,
      codes: uniqueFolded([row.code]),
      keys: uniqueFolded([label, row.name, ...(aliasesByCode.get(row.code) ?? [])]),
    };
  });
}

const cache = new Map<PickKind, readonly SearchRow[]>();

export function catalogRows(kind: PickKind): readonly SearchRow[] {
  let rows = cache.get(kind);
  if (!rows) {
    switch (kind) {
      case "languages":
        rows = languageRows();
        break;
      case "countries":
        rows = countryRows();
        break;
      case "regions":
        rows = regionRows();
        break;
      default: {
        const _never: never = kind;
        return _never;
      }
    }
    cache.set(kind, rows);
  }
  return rows;
}

export function pickLabel(kind: PickKind, id: string): string {
  switch (kind) {
    case "languages":
      return local(languageNames, id, languageName(id));
    case "countries":
      return COUNTRY_NAMES[id] ? local(regionNames, id, COUNTRY_NAMES[id]) : id;
    case "regions":
      return localRegion(id, regionName(id));
    default: {
      const _never: never = kind;
      return _never;
    }
  }
}
