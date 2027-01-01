import { COUNTRY_NAMES } from "./countries.ts";
import { isNoLanguageCode, languageName, normalizeLang } from "./languages.ts";
import {
  collapseDottedInitials,
  expandCompassInitials,
  flagCountryCodes,
  foldText,
  stripFlags,
} from "./normalize.ts";
import {
  AMBIGUOUS_PLACES,
  CITY_ALT_COUNTRIES,
  CITY_OWN_CODES,
  countriesForForeignStateCode,
  countriesForSubdivisionCode,
  SUBDIVISION_NAMES,
  UPPERCASE_PLACE_CODES,
  US_STATE_CODES,
} from "./places.ts";
import {
  REGION_PHRASES,
  REGIONS,
  regionName,
  regionsForCountry,
  regionsFromLocation,
} from "./regions.ts";
import {
  effectiveFilterInaccurateLocation,
  effectiveFilterLocationMismatch,
  effectiveFilterQuotes,
  effectiveMatchLogic,
  hasStandaloneIntegrityFilter,
} from "./settings.ts";
import type { CountryIndex, FilterMode, Settings, TweetRecord, UserRecord } from "./types.ts";

const NOT_IN_PICKS = "Not in your Focus picks";

export function effectiveFilterMode(settings: Settings): FilterMode {
  if (settings.filterMode === "only" && settings.onlyShowUnlocked) return "only";
  return "hide";
}

export type MatchDecision = {
  /** Why the post matches a pick, in plain words; null when it does not. */
  hit: string | null;
  /** Something about the post or author was known (so no hit means "not a match"). */
  decided: boolean;
  /** X tagged the post itself as having no language (photo, link, emoji or mentions only). */
  noLanguage?: boolean;
  /** In AND mode, narrows which dimension was missing for Focus mode's unknown note. */
  missing?: "location" | "language" | "location and language";
  /** Pro F3b integrity exclusion reason (applies in Hide AND overrides Focus inclusion). */
  exclude?: string | null;
};

export function actionReason(decision: MatchDecision, settings: Settings): string | null {
  if (decision.exclude) return decision.exclude;
  if (hideListsEmpty(settings)) return null;
  const mode = effectiveFilterMode(settings);
  switch (mode) {
    case "hide":
      return decision.hit;
    case "only":
      return focusReason(decision, settings);
    default: {
      const _never: never = mode;
      return _never;
    }
  }
}

/**
 * Focus mode ("Only show") keeps proven matches and sets everything else aside:
 * - a match for any pick keeps the post (or both place and language in AND mode);
 * - something is known but none of it matches: set aside;
 * - nothing is known: set aside too (the store listing promises this), with a
 *   reason that says what was missing;
 * - except a post X tags as having no language (photo, link, emoji) when only
 *   languages are ticked (or when geo already matched in AND mode): the language
 *   pick has nothing to judge, so it stays.
 */
function focusReason(decision: MatchDecision, settings: Settings): string | null {
  if (decision.hit) return null;
  if (decision.decided) return NOT_IN_PICKS;
  const geoPicked = geoPicks(settings);
  const langPicked = settings.hiddenLanguageCodes.length > 0;
  if (decision.noLanguage && !geoPicked) return null;
  const unknown =
    decision.missing ??
    (geoPicked && langPicked ? "location and language" : geoPicked ? "location" : "language");
  return `${NOT_IN_PICKS} (${unknown} unknown)`;
}

// ---------------------------------------------------------------------------
// Location parsing
// ---------------------------------------------------------------------------

type EntryKind = "country" | "subdivision" | "city" | "ambiguous" | "region";

type Entry = {
  kind: EntryKind;
  /** Possible countries, most likely first. Empty for region phrases. */
  countries: string[];
  /** Ambiguous names: reading with no context, and right after an unknown place. */
  alone?: string | null;
  afterPlace?: string | null;
  /** Only when written with a capital letter ("Chad", not "chad"). */
  capitalOnly?: boolean;
  /** Only when written in all capitals ("ABD", "EUA"), never lowercase names like "Abd" or "ʻEua". */
  upperOnly?: boolean;
  /** Cities: their own province code, which is also a US state code ("Palermo, PA"). */
  ownCode?: string;
};

type Derived = {
  phrases: Map<string, Entry>;
  /** First token -> longest phrase (in tokens) starting with it. */
  maxTokens: Map<string, number>;
  iso2: Set<string>;
  /** Upper-case ISO3 -> ISO2. */
  iso3: Map<string, string>;
  /** Names in scripts written without spaces (日本, กรุงเทพ), longest first. */
  scriptNames: [string, Entry][];
  cache: Map<string, string[]>;
};

/** Names that are also everyday words: "Chad", "Mesa", "Amarillo", but not "mesa redonda". */
const CAPITAL_ONLY = new Set(["chad", "mesa", "amarillo"]);
/** Foreign acronyms that collide with lowercase/titlecase Arabic/Pacific words ("Abd", "ʻEua"). */
const UPPER_ONLY = new Set(["abd", "eua"]);
const NO_SPACE_SCRIPT = new RegExp(
  `[${["Han", "Hiragana", "Katakana", "Thai", "Lao", "Khmer", "Myanmar", "Hangul"]
    .map((script) => `\\p{Script=${script}}`)
    .join("")}]`,
  "u",
);
const CACHE_LIMIT = 5000;
const derivedByIndex = new WeakMap<CountryIndex, Derived>();

function derive(index: CountryIndex): Derived {
  const known = derivedByIndex.get(index);
  if (known) return known;
  const phrases = new Map<string, Entry>();
  const subdivisions = new Set(Object.keys(SUBDIVISION_NAMES).map(foldText));
  const ambiguous = new Map(Object.entries(AMBIGUOUS_PLACES).map(([name, v]) => [foldText(name), v]));
  const alts = new Map(Object.entries(CITY_ALT_COUNTRIES).map(([name, v]) => [foldText(name), v]));

  // Lowest priority first: region phrases only consume their words ("Latin America"
  // must not leave "america" for the US alias), then cities, then names.
  for (const key of REGION_PHRASES.keys()) phrases.set(key, { kind: "region", countries: [] });
  for (const [key, code] of index.cities) {
    const entry: Entry = { kind: "city", countries: [code, ...(alts.get(key) ?? [])] };
    if (CITY_OWN_CODES[key]) entry.ownCode = CITY_OWN_CODES[key];
    if (CAPITAL_ONLY.has(key)) entry.capitalOnly = true;
    if (UPPER_ONLY.has(key)) entry.upperOnly = true;
    phrases.set(key, entry);
  }
  for (const [key, code] of index.names) {
    const amb = ambiguous.get(key);
    const entry: Entry = amb
      ? { kind: "ambiguous", countries: amb.countries, alone: amb.alone, afterPlace: amb.afterPlace }
      : { kind: subdivisions.has(key) ? "subdivision" : "country", countries: [code] };
    if (CAPITAL_ONLY.has(key)) entry.capitalOnly = true;
    if (UPPER_ONLY.has(key)) entry.upperOnly = true;
    phrases.set(key, entry);
  }
  // Hashtag spellings: #NewYork, #SouthAfrica.
  for (const [key, entry] of [...phrases]) {
    if (entry.kind === "region" || entry.kind === "ambiguous") continue;
    const parts = key.split(" ");
    const joined = parts.join("");
    if (parts.length >= 2 && parts.length <= 3 && joined.length >= 7 && !phrases.has(joined)) {
      phrases.set(joined, entry);
    }
  }

  const maxTokens = new Map<string, number>();
  const scriptNames: [string, Entry][] = [];
  for (const [key, entry] of phrases) {
    const parts = key.split(" ");
    const first = parts[0]!;
    maxTokens.set(first, Math.max(maxTokens.get(first) ?? 0, parts.length));
    if (NO_SPACE_SCRIPT.test(key) && parts.length === 1) scriptNames.push([key, entry]);
  }
  scriptNames.sort((a, b) => b[0].length - a[0].length);

  const iso3 = new Map<string, string>();
  for (const [code, iso2] of index.iso3) iso3.set(code.toUpperCase(), iso2);

  const derived: Derived = {
    phrases,
    maxTokens,
    iso2: new Set([...index.names.values(), ...index.cities.values()]),
    iso3,
    scriptNames,
    cache: new Map(),
  };
  derivedByIndex.set(index, derived);
  return derived;
}

type Token = {
  text: string;
  /** Written in capitals ("IN", "USA"), at least two letters. */
  upper: boolean;
  capital: boolean;
  /** Comma-separated part within the group. */
  level: number;
};

type Item = {
  kind: EntryKind | "code";
  countries: string[];
  start: number;
  end: number;
  level: number;
  segment: number;
  /** Words come before it in the same segment. */
  hasPrefix: boolean;
  /** Starts a comma part that follows another part: "Macon, Georgia". */
  afterComma: boolean;
  entry?: Entry;
  code?: string;
  /** Codes only: countries whose state code it also is ("TN" is Tamil Nadu too). */
  foreign?: string[];
  /** Set by a neighbour: the country it resolves to, or null to drop it. */
  pinned?: string | null;
};

// Separators between independent locations ("London | Lagos", "Paris / LA").
const GROUP_SEPARATOR =
  /[|/\\·•;\n\r+→>~]+|\.(?=\s|$)|\s[-–—]+\s|[–—]|\p{Extended_Pictographic}+/u;
// Separators between the levels of one location ("Austin, Texas, USA").
const LEVEL_SEPARATOR = /[,()[\]{}:]+/;
const WORD_SEPARATOR = /[^\p{L}\p{N}\p{M}]+/u;
// Words that join separate places inside one part ("Berlin & LA", "Lagos to London").
const LIST_WORDS = new Set(["and", "or", "to", "via", "from", "vs", "x"]);

const URLS = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|(?<![\p{L}\p{N}_.])@\w+/giu;
// Bare domains ("site.de", "example.in/about"). The top-level part must be lower case,
// so "St.Louis" or "Lagos.Nigeria" are kept.
const DOMAINS = /[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.[a-z]{2,12}(?:\/\S*)?(?=$|[\s,;|)])/gu;
// "St. Louis", "St Kitts", "st louis" -> "Saint ..." so "St" is never read as São
// Tomé (ST). All-caps forms need the dot: "MT USA" is Montana, not "Mount USA".
const SAINT =
  /(?<![\p{L}\p{N}])(?:(St|Ste)(?:\.\s*|\s+)(?=\p{Lu})|(ST|STE|st|ste)\.\s*(?=\p{L})|(st)\s+(?=\p{Ll}))/gu;
const MOUNT_FORT =
  /(?<![\p{L}\p{N}])(?:(Mt|Ft)(?:\.\s*|\s+)(?=\p{Lu})|(MT|FT|mt|ft)\.\s*(?=\p{L})|(mt|ft)\s+(?=\p{Ll}))/gu;

/**
 * Codes that are ordinary words, slang or job acronyms. After another word in the
 * same part ("Follow ME", "Photo ID", "Tired AF", "Tech PR", "Head of BD") they only
 * count when that word is a known city ("Portland ME", "Kabul AF", "San Juan PR").
 * As a whole part they still count ("Rincon, PR"). ACT is not one: Australians write
 * "Suburb ACT" ("Tuggeranong ACT"), and Canberra's suburbs are not in the tables.
 */
const TRAILING_CODE_WORDS = new Set([
  "AF", "AI", "AM", "AN", "AS", "AT", "BD", "BE", "BY", "DE", "DO", "ES", "GM", "GO",
  "HE", "HI", "HR", "ID", "IF", "IN", "IS", "IT", "ME", "MY", "NO", "OH", "OK", "OR", "PM",
  "PR", "SE", "SO", "ST", "TO", "TV", "UP", "WE",
]);
/**
 * US state codes that are also words or acronyms in all-caps text ("LOVE YOU MA",
 * "VR AR", "MARVEL DC"): an all-caps "TOWN ST" needs a known city before them.
 */
const CAPS_WORD_CODES = new Set(["AL", "AR", "CO", "DC", "IA", "MA", "MD", "MS", "PA", "WA"]);
/**
 * AP-style state abbreviations ("Springfield, Mass.", "Pasadena, Calif."). Those that
 * are also common words (Wash., Miss., Ill., Ore., Del., Ind.) are left out.
 */
const AP_STATE_ABBREVIATIONS: Record<string, string> = {
  ala: "AL",
  ariz: "AZ",
  ark: "AR",
  calif: "CA",
  colo: "CO",
  conn: "CT",
  fla: "FL",
  kan: "KS",
  kans: "KS",
  mass: "MA",
  mich: "MI",
  minn: "MN",
  neb: "NE",
  nebr: "NE",
  nev: "NV",
  okla: "OK",
  oreg: "OR",
  penn: "PA",
  tenn: "TN",
  wis: "WI",
  wisc: "WI",
  wyo: "WY",
};
/** Lower-case state codes that are also everyday words ("you, me", "Sunday, mass"). */
const LOWER_CODE_WORDS = new Set(["me", "mass"]);
/** Codes that mean nothing on their own ("IT", "OK", "PS"). */
const STANDALONE_CODE_WORDS = new Set([
  "AI", "AM", "AS", "AT", "BE", "BY", "DJ", "DM", "DO", "GM", "HI", "IS", "IT", "MC", "ME",
  "MY", "OK", "OR", "PM", "PS", "SO", "TO", "TV",
]);
/**
 * Codes that are far more often acronyms than places ("AI/ML", "EU/NA", "Founder,
 * VC", "Engineer, QA"). Wherever they stand, they count only right after a known
 * city ("Windhoek, NA", "Doha, QA").
 */
const ACRONYM_CODES = new Set([
  "AI", "AM", "BI", "BS", "CV", "CX", "DJ", "DM", "ER", "FM", "GG", "GL", "GM", "IO", "MC",
  "ML", "NA", "PM", "QA", "TM", "TV", "VC",
]);
/**
 * A bare code that is both a country and a US/Canadian/Australian state ("MA",
 * "IN", "CA") is ambiguous on its own and decides nothing, except "LA", which on X
 * is Los Angeles far more often than Laos, and the small provinces that lose to the
 * country as they do after a place (NL, SK). "PE" stays open: Peru, Prince Edward
 * Island and Brazil's Pernambuco are all common. A flag that names one of the
 * readings beats these defaults ("LA 🇱🇦", "NL 🇨🇦").
 */
const STANDALONE_COLLISIONS: Record<string, string | null> = { LA: "US", NL: "NL", SK: "SK" };
/**
 * "City, XX" where the city is not in the tables and XX is both a state code and a
 * country code. US "City, ST" is by far the most common form on X, so the state
 * reading wins; foreign cities of any size are in the tables, so "Jaipur, IN" and
 * "Munich, DE" still resolve by the city. Exceptions: small provinces lose to the
 * country (NL, PE, SK), and DE/SA stay undecided (Germans write "Stadt, DE";
 * "SA" is Saudi Arabia, South Australia or South Africa). MG after an unknown town
 * is far more often Minas Gerais than Madagascar, so it stays undecided too, also
 * after a dash or slash ("Lavras/MG", see pinAcrossGroups). Flags beat these
 * defaults.
 */
const AFTER_PLACE_COLLISIONS: Record<string, string | null> = {
  DE: null,
  MG: null,
  NL: "NL",
  PE: "PE",
  SK: "SK",
  SA: null,
  NU: "CA",
  YT: "CA",
};
/** Upper-case country abbreviations that are not ISO codes ("RD": República Dominicana). */
const UPPERCASE_COUNTRY_CODES: Record<string, string> = { DR: "DO", RD: "DO" };
/** Names that also open a title, where they do not count before "of" ("Free State of Florida"). */
const NOT_BEFORE_OF = new Set(["free state"]);
/** ISO3 codes that are English words, names or common acronyms ("ETH", "GEO", "UGA"). */
const ISO3_WORDS = new Set([
  "AIA", "ALA", "AND", "ARE", "ARM", "ATF", "BEN", "BLM", "BRB", "CAF", "CAN", "COD", "COL",
  "COM", "CUB", "DJI", "DOM", "EST", "ETH", "FIN", "GAB", "GEO", "GIN", "GRL", "GUM", "GUY",
  "HUN", "IOT", "IRL", "JAM", "KEN", "LIE", "MAC", "MDA", "MUS", "NAM", "NIC", "NOR", "PAN",
  "PER", "PNG", "POL", "PRY", "SEN", "SOM", "SSD", "TLS", "TON", "UGA", "VAT",
]);

function isUpperWord(word: string): boolean {
  return word.length >= 2 && word === word.toUpperCase() && word !== word.toLowerCase();
}

function foldWord(word: string): string[] {
  const folded = /^[\x00-\x7f]*$/.test(word) ? word.toLowerCase() : foldText(word);
  return folded ? folded.split(" ") : [];
}

// Compass initials are spelled out before the ". " group split, which would
// otherwise cut "N." off "N. Korea".
function cleanLocation(text: string): string {
  return expandCompassInitials(collapseDottedInitials(text.replace(URLS, " "), true))
    .replace(DOMAINS, " ")
    .replace(SAINT, (_match, title?: string, other?: string, lower?: string) =>
      (title ?? other ?? lower ?? "").toLowerCase() === "ste" ? "Sainte " : "Saint ",
    )
    .replace(MOUNT_FORT, (match: string) => (match[0]!.toLowerCase() === "m" ? "Mount " : "Fort "))
    .replace(/&/g, " and ");
}

function tokenizeGroup(group: string): Token[] {
  const tokens: Token[] = [];
  group.split(LEVEL_SEPARATOR).forEach((part, level) => {
    for (const word of part.split(WORD_SEPARATOR)) {
      if (!word) continue;
      const upper = isUpperWord(word);
      const capital = word[0] !== word[0]!.toLowerCase();
      for (const text of foldWord(word)) tokens.push({ text, upper, capital, level });
    }
  });
  return tokens;
}

/** Countries named in free text (profile location, place tag). Order of appearance. */
export function countriesFromLocation(text: string, index: CountryIndex): string[] {
  const derived = derive(index);
  const cached = derived.cache.get(text);
  if (cached) return [...cached];
  const found = parseLocation(text, derived);
  if (derived.cache.size >= CACHE_LIMIT) derived.cache.clear();
  derived.cache.set(text, found);
  return [...found];
}

// A dash between two words, which splits groups ("Cali - Colombia", "Paris–Berlin").
const DASH_BETWEEN_WORDS = /(?<![\p{L}\p{M}])([\p{L}\p{M}]+)(?:\s+[-–—]+\s+|[–—]+)(?=([\p{L}\p{M}]+))/gu;

/**
 * A name the tables list with a hyphen, written with a spaced or long dash ("Vitoria
 * - Gasteiz", "KwaZulu – Natal"), is one name, not two places. Only an exact
 * two-word name counts, so "Cali - Colombia" and "London - Paris" stay apart.
 */
function joinDashedNames(text: string, derived: Derived): string {
  return text.replace(DASH_BETWEEN_WORDS, (match: string, first: string, second: string) =>
    derived.phrases.has(foldText(`${first} ${second}`)) ? `${first}-` : match,
  );
}

function parseLocation(text: string, derived: Derived): string[] {
  const flags = flagCountryCodes(text).filter((code) => code in COUNTRY_NAMES || derived.iso2.has(code));
  const cleaned = joinDashedNames(cleanLocation(stripFlags(text)), derived);
  const groups: Item[][] = [];
  for (const group of cleaned.split(GROUP_SEPARATOR)) {
    if (!group || !group.trim()) continue;
    groups.push(parseGroup(tokenizeGroup(group), derived));
  }
  pinAcrossGroups(groups);
  const out = new Set<string>();
  for (const items of groups) for (const code of resolveItems(items, flags)) out.add(code);
  // Flags never add a country next to a named place: many profiles add them for
  // heritage or solidarity ("NYC 🇺🇦"). They only pick between the readings of a
  // place the words leave open ("Cali 🇨🇴"), or stand in when no place is named.
  if (out.size === 0) for (const code of flags) out.add(code);
  return [...out];
}

/**
 * A world city's small US namesake (Paris, Texas; Berlin, New Hampshire). The US
 * flag is the most common heritage or solidarity flag on X, and "London | USA"
 * lists two places as often as it names one, so only a US state picks the namesake
 * ("Paris - Texas", "Berlin, NH"). Names whose readings are equally common
 * (Georgia, Jersey) are "ambiguous", not cities, and a flag still picks for them.
 */
function usNamesake(item: Item, country: string, via: "country" | "subdivision" | "flag"): boolean {
  return country === "US" && via !== "subdivision" && item.kind === "city" && item.countries[0] !== "US";
}

/**
 * The readings of a place that a lone US, Canadian or Australian code after it can
 * confirm. A US state code confirms only the place's own country ("Seattle / WA"),
 * since NY, LA and DC also stand for cities ("London / NY" lists two places); a
 * province code, which does not, confirms any reading ("London - ON", "Sydney /
 * NS"), and so does any code after a name with equally common readings ("Georgia
 * / GA").
 */
function provinceReadings(item: Item, code: string): string[] {
  if (item.kind === "ambiguous" || !US_STATE_CODES.has(code)) return readings(item);
  return item.countries.slice(0, 1);
}

/**
 * A group that names only one place can settle the place just before it:
 * - a country or state settles a city when it is one of the city's readings
 *   ("Cali - Colombia", "Hyderabad | Sindh"), except a bare "USA" after a world
 *   city ("Paris | USA", see usNamesake);
 * - a lone state code confirms a place there, as "City, ST" does: another
 *   country's ("Porto Alegre - RS", "Kochi - KL", "Tijuana - BC"), or a US,
 *   Canadian or Australian one ("Regina - SK", "London - ON", "Perth / WA", see
 *   provinceReadings).
 * Two unrelated places stay two places ("London | Lagos", "London / LA").
 */
function pinAcrossGroups(groups: Item[][]): void {
  for (let g = 1; g < groups.length; g += 1) {
    const named = groups[g]!.filter((item) => item.kind !== "region");
    const place = named[0];
    const before = groups[g - 1]!.filter((item) => item.kind !== "region");
    const last = before[before.length - 1];
    // "Lavras/MG", "Pouso Alegre - MG": a town missing from the tables, then a lone
    // code. Read it as "Town, MG", so the codes that decide nothing there do not here.
    const afterUnknownTown = groups[g - 1]!.length === 0 && named.length === 1 && !place?.hasPrefix;
    if (afterUnknownTown && place?.kind === "code" && AFTER_PLACE_COLLISIONS[place.code ?? ""] === null) {
      place.pinned = null;
    }
    if (named.length !== 1 || !place || !last) continue;
    const lastIsCity = last.kind === "city" || last.kind === "ambiguous";
    if (place.kind === "country" || place.kind === "subdivision") {
      const country = place.countries[0];
      if (lastIsCity && country && last.countries.includes(country) && !usNamesake(last, country, place.kind)) {
        last.pinned ??= country;
      }
    } else if (place.code !== undefined && !place.hasPrefix && last.kind !== "code") {
      const confirmed =
        intersect(countriesForForeignStateCode(place.code), readings(last))[0] ??
        intersect(countriesForSubdivisionCode(place.code), provinceReadings(last, place.code))[0];
      if (!confirmed) continue;
      place.pinned = confirmed;
      if (lastIsCity) last.pinned ??= confirmed;
    }
  }
}

/**
 * One location, possibly with several comma-separated levels ("Austin, Texas, USA").
 * List words that no phrase consumed ("Berlin & LA") start a new segment: places on
 * either side are listed side by side, not one inside the other.
 */
function parseGroup(tokens: Token[], derived: Derived): Item[] {
  const at: Cursor = { tokens, segment: 0, segmentStart: 0 };
  const items: Item[] = [];
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i]!;
    const phrase = matchPhrase(tokens, i, derived);
    if (phrase) {
      const [len, entry] = phrase;
      items.push(makeItem(at, entry.kind, entry.countries, i, i + len, entry));
      i += len;
      continue;
    }
    const lower = token.upper ? null : lowerCaseCode(at, i, items);
    if (!lower && isListWord(token)) {
      at.segment += 1;
      at.segmentStart = i + 1;
      i += 1;
      continue;
    }
    const code = token.upper || lower ? codeItem(at, i, items, derived, lower) : null;
    if (code) items.push(code);
    else if (NO_SPACE_SCRIPT.test(token.text)) items.push(...scriptItems(at, i, derived));
    i += 1;
  }
  return items;
}

function matchPhrase(tokens: Token[], start: number, derived: Derived): [number, Entry] | null {
  const first = tokens[start]!;
  let max = derived.maxTokens.get(first.text) ?? 0;
  if (max === 0) return null;
  let end = start;
  while (end < tokens.length && tokens[end]!.level === first.level) end += 1;
  max = Math.min(max, end - start);
  for (let len = max; len > 0; len -= 1) {
    const key = len === 1 ? first.text : tokens.slice(start, start + len).map((t) => t.text).join(" ");
    const entry = derived.phrases.get(key);
    if (!entry) continue;
    if (entry.capitalOnly && !first.capital) continue;
    if (entry.upperOnly && !first.upper) continue;
    const after = tokens[start + len];
    if (NOT_BEFORE_OF.has(key) && after?.text === "of" && after.level === first.level) continue;
    return [len, entry];
  }
  return null;
}

/** Where the parser is in a group: the tokens and the current list segment. */
type Cursor = { tokens: Token[]; segment: number; segmentStart: number };

function makeItem(
  at: Cursor,
  kind: Item["kind"],
  countries: string[],
  start: number,
  end: number,
  entry?: Entry,
): Item {
  const level = at.tokens[start]!.level;
  const levelStart = start === 0 || at.tokens[start - 1]!.level !== level;
  return {
    kind,
    countries,
    start,
    end,
    level,
    segment: at.segment,
    hasPrefix: start > at.segmentStart,
    afterComma: levelStart && level > 0 && start > 0,
    entry,
  };
}

/**
 * A US, Canadian or Australian state code in lower or title case ("cambridge, ma",
 * "Athens, Ga.") or an AP abbreviation ("Springfield, Mass."), returned in capitals.
 * It counts only where "City, ST" puts it: as a whole comma part after another part,
 * or as the last word right after a known city ("athens ga"). LOWER_CODE_WORDS also
 * need a place right before them ("coffee, tea, me").
 */
function lowerCaseCode(at: Cursor, i: number, items: Item[]): string | null {
  const { tokens } = at;
  const token = tokens[i]!;
  const code = AP_STATE_ABBREVIATIONS[token.text] ?? token.text.toUpperCase();
  if (!/^[A-Z]{2,3}$/.test(code) || countriesForSubdivisionCode(code).length === 0) return null;
  const before = tokens[i - 1];
  const after = tokens[i + 1];
  if (i <= at.segmentStart || !before || (after && after.level === token.level)) return null;
  const prev = items[items.length - 1];
  const adjacent = prev !== undefined && prev.end === i && prev.kind !== "region" ? prev : null;
  if (before.level !== token.level) {
    const needsPlace = LOWER_CODE_WORDS.has(token.text);
    return needsPlace && (!adjacent || adjacent.kind === "code") ? null : code;
  }
  return adjacent?.kind === "city" && !TRAILING_CODE_WORDS.has(code) ? code : null;
}

/**
 * An upper-case code counts only where a place would go: as a whole part
 * ("Lagos, NG", "TX") or as the last word of a part after another word
 * ("Houston TX"), and never inside an all-caps sentence unless it follows a
 * known city ("ATHENS GA") or ends a short "TOWN ST" ("KATY TX").
 * `lower` is a lower-case state code already placed by lowerCaseCode.
 */
function codeItem(
  at: Cursor,
  i: number,
  items: Item[],
  derived: Derived,
  lower: string | null = null,
): Item | null {
  const { tokens } = at;
  const token = tokens[i]!;
  const code = lower ?? token.text.toUpperCase();
  if (!/^[A-Z]{2,4}$/.test(code)) return null;
  const inPart = (t: Token | undefined) => t !== undefined && t.level === token.level && !isListWord(t);
  let partStart = i;
  while (partStart > at.segmentStart && inPart(tokens[partStart - 1])) partStart -= 1;
  let partEnd = i + 1;
  while (inPart(tokens[partEnd])) partEnd += 1;
  const whole = partStart === i && partEnd === i + 1;
  const last = partEnd === i + 1;
  const prev = items[items.length - 1];
  const adjacent = prev !== undefined && prev.end === i && prev.kind !== "region" ? prev : null;
  const afterCity = adjacent?.kind === "city";
  if (ACRONYM_CODES.has(code) && !afterCity) return null;
  if (!whole) {
    if (!last) return null;
    const part = tokens.slice(partStart, partEnd);
    if (part.every((t) => t.upper) && !afterCity && !capsTownAndState(part, code)) return null;
    if (TRAILING_CODE_WORDS.has(code) && !afterCity) return null;
  }
  const hasPrefix = i > at.segmentStart;
  const make = (kind: Item["kind"], countries: string[]): Item => ({
    ...makeItem(at, kind, countries, i, i + 1),
    code,
  });

  const city = UPPERCASE_PLACE_CODES[code];
  if (city) return make("city", [city]);
  const country = UPPERCASE_COUNTRY_CODES[code];
  if (country) return make("country", [country]);
  if (code.length === 3 && whole && !ISO3_WORDS.has(code)) {
    const iso2 = derived.iso3.get(code);
    if (iso2) return make("country", [iso2]);
  }
  const states = countriesForSubdivisionCode(code);
  const iso2 = code.length === 2 && derived.iso2.has(code) ? code : null;
  const countries = iso2 ? [...states, iso2] : states;
  const foreign = countriesForForeignStateCode(code).filter((c) => !countries.includes(c));
  if (countries.length === 0) {
    // Another country's state code only confirms the place before it ("La Paz, BCS"),
    // or, standing alone, the group before it ("La Paz - BCS", see pinAcrossGroups).
    const confirmed = adjacent ? intersect(foreign, readings(adjacent)) : [];
    if (confirmed.length > 0) return make("code", confirmed);
    return whole && !hasPrefix && foreign.length > 0 ? { ...make("code", []), foreign } : null;
  }
  if (!hasPrefix && whole && STANDALONE_CODE_WORDS.has(code)) return null;
  const item = make("code", countries);
  if (foreign.length > 0) item.foreign = foreign;
  return item;
}

/** All-caps "TOWN ST" or "TWO WORD TOWN ST" for a town missing from the tables. */
function capsTownAndState(part: Token[], code: string): boolean {
  return (
    part.length <= 3 &&
    US_STATE_CODES.has(code) &&
    !TRAILING_CODE_WORDS.has(code) &&
    !CAPS_WORD_CODES.has(code)
  );
}

function isListWord(token: Token): boolean {
  return LIST_WORDS.has(token.text) && !token.upper;
}

/** Native names inside a token of a script written without spaces ("日本東京"). */
function scriptItems(at: Cursor, i: number, derived: Derived): Item[] {
  let rest = at.tokens[i]!.text;
  const found: [number, Entry][] = [];
  for (const [name, entry] of derived.scriptNames) {
    const pos = rest.indexOf(name);
    if (pos < 0) continue;
    found.push([pos, entry]);
    rest = rest.slice(0, pos) + " ".repeat(name.length) + rest.slice(pos + name.length);
  }
  return found
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => makeItem(at, entry.kind, entry.countries, i, i + 1, entry));
}

function intersect(first: string[], second: string[]): string[] {
  return first.filter((code) => second.includes(code));
}

/** Every country a place can mean, including the foreign state readings of a code. */
function readings(item: Item): string[] {
  return item.foreign ? [...item.countries, ...item.foreign] : item.countries;
}

/**
 * Decide what each place in one location means: first from its right-hand
 * neighbour (resolvePair); anything still open then takes a country named
 * elsewhere in the same segment ("Springfield, IL, USA"), else a reading a flag
 * names ("Cali 🇨🇴", "NL 🇨🇦"; not a US namesake, "London 🇺🇸"), else its default
 * reading.
 */
function resolveItems(items: Item[], flags: string[]): string[] {
  for (let i = 0; i < items.length - 1; i += 1) resolvePair(items[i]!, items[i + 1]!);

  const explicit = new Map<number, Set<string>>();
  const settled = (item: Item): string | null | undefined => {
    if (item.pinned !== undefined) return item.pinned;
    if (item.kind === "country" || item.kind === "subdivision") return item.countries[0] ?? null;
    // A code that is also another country's state code stays open for a flag ("RS 🇧🇷").
    if (item.kind === "code" && item.countries.length === 1 && !item.foreign) {
      return item.countries[0]!;
    }
    return undefined;
  };
  for (const item of items) {
    const code = settled(item);
    if (!code) continue;
    const set = explicit.get(item.segment) ?? new Set<string>();
    set.add(code);
    explicit.set(item.segment, set);
  }

  const out: string[] = [];
  for (const item of items) {
    if (item.kind === "region") continue;
    let code = settled(item);
    if (code === undefined) {
      const context = explicit.get(item.segment);
      code =
        item.countries.find((c) => context?.has(c)) ??
        readings(item).find((c) => flags.includes(c) && !usNamesake(item, c, "flag")) ??
        fallback(item);
    }
    if (code) out.push(code);
  }
  return out;
}

/**
 * Two neighbouring places in one segment, such as "City, State":
 * - a reading they share wins for both ("Atlanta, Georgia", "London, ON",
 *   "Chennai, TN" as Tamil Nadu, "Tijuana, BC" as Baja California), and so does a
 *   city's own province code ("Palermo, PA");
 * - a city before a US state code is the US town of that name ("Venice, CA",
 *   "Oxford, MS"), since "City, ST" is the usual way to write a US place and many
 *   US towns share a name with a city abroad;
 * - a city before a state or country name is in that place ("London, Kentucky",
 *   "Oxford, Georgia"), while a known city wins over a country code that is not a
 *   US state ("Durban, SA");
 * - a country or state name before a state code is a town named after it
 *   ("Lebanon, PA", "Poland, OH");
 * - a city abbreviation after another place is not a second place ("Kochi, KL",
 *   Kerala), and a code cannot hold a state of another country ("PH, Rivers State").
 */
function resolvePair(item: Item, next: Item): void {
  if (item.segment !== next.segment || item.kind === "region" || next.kind === "region") return;
  if (next.code !== undefined && next.code === item.entry?.ownCode) {
    item.pinned ??= item.countries[0]!;
    next.pinned = item.countries[0]!;
    return;
  }
  const shared = intersect(readings(item), readings(next));
  if (next.kind === "city") {
    if (next.code !== undefined && shared.length === 0) next.pinned = null;
    return;
  }
  if (shared.length > 0) {
    if (item.kind !== "code" || readings(item).length > 1) item.pinned ??= shared[0]!;
    if (readings(next).length > 1) next.pinned ??= shared[0]!;
    return;
  }
  const nextCode = next.kind === "code" ? next.code : undefined;
  const nextIsIsoCode = nextCode !== undefined && next.countries.includes(nextCode);
  switch (item.kind) {
    case "country":
    case "subdivision": {
      const state = nextCode ? countriesForSubdivisionCode(nextCode)[0] : undefined;
      if (state) {
        item.pinned = null;
        next.pinned = state;
      }
      return;
    }
    case "code":
      if (!nextIsIsoCode) item.pinned ??= null;
      return;
    case "city":
    case "ambiguous":
      break;
    default: {
      const _never: never = item.kind;
      return _never;
    }
  }
  if (next.kind === "ambiguous") {
    const after = next.entry?.afterPlace;
    if (item.kind === "city" && after) {
      item.pinned ??= null;
      next.pinned ??= after;
    }
    return;
  }
  if (nextCode !== undefined && US_STATE_CODES.has(nextCode)) {
    item.pinned ??= null;
    next.pinned ??= "US";
  } else if (nextIsIsoCode) next.pinned = null;
  else item.pinned ??= null;
}

function fallback(item: Item): string | null {
  switch (item.kind) {
    case "ambiguous":
      return (item.afterComma ? item.entry?.afterPlace : item.entry?.alone) ?? null;
    case "code": {
      const code = item.code ?? "";
      if (item.hasPrefix && code in AFTER_PLACE_COLLISIONS) return AFTER_PLACE_COLLISIONS[code]!;
      // One country of its own, plus other countries' state codes: that country.
      if (item.countries.length === 1) return item.countries[0]!;
      if (!item.hasPrefix) return code in STANDALONE_COLLISIONS ? STANDALONE_COLLISIONS[code]! : null;
      return item.countries[0] ?? null;
    }
    default:
      return item.countries[0] ?? null;
  }
}

const X_LABEL_SUFFIX = /\s+(?:app store|android app|google play|ios app|iphone app|ipad app|app)$/;

/**
 * Countries in one of X's own labels ("Account based in: Georgia", "Connected via:
 * India App Store"). X shows country names there, so an exact name wins ("Georgia"
 * is the country); anything else is parsed like a location.
 */
function xLabelCountries(text: string, index: CountryIndex): string[] {
  const folded = foldText(text).replace(X_LABEL_SUFFIX, "");
  const exact = folded ? index.names.get(folded) : undefined;
  if (exact) return [exact];
  return countriesFromLocation(text, index);
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

type GeoField = "place" | "basedIn" | "connectedVia" | "location";

const FIELD_LABEL: Record<GeoField, string> = {
  place: "Place",
  basedIn: "Account based in",
  connectedVia: "Connected via",
  location: "Profile location",
};

function geoReason(field: GeoField, what: string): string {
  const suffix = field === "basedIn" ? " (as shown by X)" : "";
  return `${FIELD_LABEL[field]}: ${what}${suffix}`;
}

type GeoParse = { countries: string[]; regions: string[] };

function parseGeo(text: string, field: GeoField, index: CountryIndex): GeoParse {
  const xLabel = field === "basedIn" || field === "connectedVia";
  const countries = xLabel ? xLabelCountries(text, index) : countriesFromLocation(text, index);
  // A named place beats a region word in the same text ("Europe-based, Tokyo").
  return { countries, regions: countries.length > 0 ? [] : regionsFromLocation(text) };
}

function geoDecision(parse: GeoParse, field: GeoField, settings: Settings): MatchDecision {
  for (const code of parse.countries) {
    if (settings.hiddenCountryCodes.includes(code)) {
      return { hit: geoReason(field, countryName(code)), decided: true };
    }
  }
  for (const code of parse.countries) {
    const region = regionsForCountry(code).find((id) => settings.hiddenRegionIds.includes(id));
    if (region) {
      return { hit: geoReason(field, `${countryName(code)}, ${regionName(region)}`), decided: true };
    }
  }
  const region = parse.regions.find((id) => settings.hiddenRegionIds.includes(id));
  if (region) return { hit: geoReason(field, regionName(region)), decided: true };
  return { hit: null, decided: parse.countries.length > 0 || parse.regions.length > 0 };
}

function countryName(code: string): string {
  return COUNTRY_NAMES[code] ?? code;
}

function geoPicks(settings: Settings): boolean {
  return settings.hiddenCountryCodes.length > 0 || settings.hiddenRegionIds.length > 0;
}

function emptyDecision(): MatchDecision {
  return { hit: null, decided: false };
}

function mergeDecision(first: MatchDecision, second: MatchDecision): MatchDecision {
  if (first.hit) return first;
  if (second.hit) return second;
  const out: MatchDecision = { hit: null, decided: first.decided || second.decided };
  if (first.noLanguage || second.noLanguage) out.noLanguage = true;
  return out;
}

const languagePicksCache = new WeakMap<string[], Set<string>>();

function languagePicks(settings: Settings): Set<string> {
  const codes = settings.hiddenLanguageCodes;
  let picks = languagePicksCache.get(codes);
  if (!picks) {
    picks = new Set(codes.map(normalizeLang).filter((code): code is string => code !== null));
    languagePicksCache.set(codes, picks);
  }
  return picks;
}

function langDecision(
  lang: string | null,
  source: "post" | "account",
  settings: Settings,
): MatchDecision {
  if (!lang || settings.hiddenLanguageCodes.length === 0) return emptyDecision();
  const code = normalizeLang(lang);
  if (!code) {
    return source === "post" && isNoLanguageCode(lang)
      ? { hit: null, decided: false, noLanguage: true }
      : emptyDecision();
  }
  if (languagePicks(settings).has(code)) {
    const label = source === "post" ? "Post language" : "Account language";
    return { hit: `${label}: ${languageName(code)}`, decided: true };
  }
  return { hit: null, decided: true };
}

function textDecision(
  text: string,
  field: GeoField,
  settings: Settings,
  index: CountryIndex,
): MatchDecision {
  if (!geoPicks(settings)) return emptyDecision();
  return geoDecision(parseGeo(text, field, index), field, settings);
}

/** The most specific regions in a list (drops parents of other listed regions). */
function namedRegions(ids: string[]): string[] {
  const parents = new Set(
    ids.map((id) => REGIONS.find((region) => region.id === id)?.parent).filter(Boolean),
  );
  return ids.filter((id) => !parents.has(id));
}

/**
 * Author geography, most reliable source first: X's "Account based in", then
 * "Connected via", then the free-text profile location. When "based in" shows
 * only a region, a country from the later fields refines it if it lies inside
 * that region ("South Asia" + "India Android App" -> India).
 */
function authorGeoDecision(
  author: UserRecord,
  settings: Settings,
  index: CountryIndex,
): MatchDecision {
  if (!geoPicks(settings)) return emptyDecision();
  const basedIn = author.basedIn ? parseGeo(author.basedIn, "basedIn", index) : null;
  if (basedIn && basedIn.countries.length > 0) return geoDecision(basedIn, "basedIn", settings);
  const later: [GeoParse | null, GeoField][] = [
    [author.connectedVia ? parseGeo(author.connectedVia, "connectedVia", index) : null, "connectedVia"],
    [author.location ? parseGeo(author.location, "location", index) : null, "location"],
  ];
  if (basedIn && basedIn.regions.length > 0) {
    const shown = namedRegions(basedIn.regions);
    for (const [parse, field] of later) {
      const inside = parse?.countries.filter((code) =>
        regionsForCountry(code).some((id) => shown.includes(id)),
      );
      if (inside && inside.length > 0) {
        return geoDecision({ countries: inside, regions: [] }, field, settings);
      }
    }
    return geoDecision(basedIn, "basedIn", settings);
  }
  for (const [parse, field] of later) {
    if (parse && (parse.countries.length > 0 || parse.regions.length > 0)) {
      return geoDecision(parse, field, settings);
    }
  }
  return emptyDecision();
}

function authorDecision(
  author: UserRecord | undefined,
  settings: Settings,
  index: CountryIndex,
  includeLang = true,
): MatchDecision {
  if (!author) return emptyDecision();
  return mergeDecision(
    includeLang ? langDecision(author.lang, "account", settings) : emptyDecision(),
    authorGeoDecision(author, settings, index),
  );
}

function hideListsEmpty(settings: Settings): boolean {
  return (
    settings.hiddenCountryCodes.length === 0 &&
    settings.hiddenLanguageCodes.length === 0 &&
    settings.hiddenRegionIds.length === 0
  );
}

export const INACCURATE_LOCATION_REASON = "Location flagged as possibly inaccurate (VPN/travel)";

export function isLocationInaccurate(author: UserRecord | undefined): boolean {
  return author?.locationAccurate === false;
}

/**
 * Resolves bio vs Account-based-in mismatch strictly when BOTH `basedIn` and `location`
 * resolve unambiguously to canonical ISO country codes and those country codes differ.
 * Never fires on missing text, vanity bios ("Mar-a-Lago"), or region-only X labels ("Europe").
 */
export function locationMismatchCountries(
  author: UserRecord | undefined,
  index: CountryIndex,
): { bioCountry: string; basedInCountry: string } | null {
  if (!author?.basedIn || !author?.location) return null;
  const basedInCountries = xLabelCountries(author.basedIn, index);
  if (basedInCountries.length !== 1) return null;
  const bioCountries = countriesFromLocation(author.location, index);
  if (bioCountries.length !== 1) return null;
  const bioCountry = bioCountries[0]!;
  const basedInCountry = basedInCountries[0]!;
  if (bioCountry === basedInCountry) return null;
  return { bioCountry, basedInCountry };
}

export function integrityReason(
  author: UserRecord | undefined,
  settings: Settings,
  index: CountryIndex,
): string | null {
  if (effectiveFilterInaccurateLocation(settings) && isLocationInaccurate(author)) {
    return INACCURATE_LOCATION_REASON;
  }
  if (effectiveFilterLocationMismatch(settings)) {
    const mismatch = locationMismatchCountries(author, index);
    if (mismatch) {
      return `Bio location differs from Account based in (${countryName(mismatch.bioCountry)} vs ${countryName(mismatch.basedInCountry)})`;
    }
  }
  return null;
}

export function tweetDecision(
  tweet: TweetRecord,
  author: UserRecord | undefined,
  settings: Settings,
  index: CountryIndex,
): MatchDecision {
  const integrity = integrityReason(author, settings, index);
  if (integrity) {
    return { hit: integrity, decided: true, exclude: integrity };
  }
  if (hideListsEmpty(settings)) {
    return hasStandaloneIntegrityFilter(settings) ? emptyDecision() : emptyDecision();
  }
  const hasGeo = geoPicks(settings);
  const hasLang = settings.hiddenLanguageCodes.length > 0;
  const useAnd = effectiveMatchLogic(settings) === "and" && hasGeo && hasLang;

  let geo = emptyDecision();
  if (tweet.place) {
    geo = mergeDecision(geo, textDecision(tweet.place, "place", settings, index));
  }
  if (author) {
    geo = mergeDecision(geo, authorGeoDecision(author, settings, index));
  }

  const postLang = langDecision(tweet.lang, "post", settings);
  const includeAuthorLang = !postLang.decided || effectiveFilterMode(settings) === "hide";
  const lang = mergeDecision(
    postLang,
    includeAuthorLang && author ? langDecision(author.lang, "account", settings) : emptyDecision(),
  );

  if (!useAnd) {
    // Preserve exact OR precedence: tweet.place -> postLang -> authorLang -> authorGeo.
    let out = emptyDecision();
    if (tweet.place) out = mergeDecision(out, textDecision(tweet.place, "place", settings, index));
    out = mergeDecision(out, postLang);
    return mergeDecision(out, authorDecision(author, settings, index, includeAuthorLang));
  }

  // Compound Place AND Language mode (when both geo and language picks are active).
  if (geo.hit && lang.hit) {
    return { hit: `${geo.hit} + ${lang.hit}`, decided: true };
  }
  // In Focus mode, a photo/emoji/link post from a picked place still stays when lang has nothing to judge.
  if (effectiveFilterMode(settings) === "only" && geo.hit && lang.noLanguage) {
    return { hit: geo.hit, decided: true, noLanguage: true };
  }
  // A proven miss on either side proves the compound rule did not match.
  if ((geo.decided && !geo.hit) || (lang.decided && !lang.hit)) {
    return { hit: null, decided: true };
  }
  const missing: MatchDecision["missing"] =
    !geo.decided && !lang.decided ? "location and language" : !geo.decided ? "location" : "language";
  const out: MatchDecision = { hit: null, decided: false, missing };
  if (lang.noLanguage) out.noLanguage = true;
  return out;
}

export function shouldHideTweet(
  tweet: TweetRecord,
  author: UserRecord | undefined,
  settings: Settings,
  index: CountryIndex,
): boolean {
  return actionReason(tweetDecision(tweet, author, settings, index), settings) !== null;
}

/**
 * A post card: the post itself, and in Hide mode (unless disabled via Pro rules) the post it quotes.
 * The content script judges a repost by the original post (it passes that post here with
 * `retweeted: null`), so `tweet.retweeted` is not followed. In Focus mode a quote from a picked
 * place does not keep a parent post from elsewhere.
 */
export function cardDecision(
  tweet: TweetRecord,
  users: Map<string, UserRecord>,
  settings: Settings,
  index: CountryIndex,
): MatchDecision {
  const author = tweet.authorId ? users.get(tweet.authorId) : undefined;
  const self = tweetDecision(tweet, author, settings, index);
  if (self.exclude || self.hit) return self;
  const mode = effectiveFilterMode(settings);
  switch (mode) {
    case "only":
      return self;
    case "hide": {
      if (!tweet.quoted || !effectiveFilterQuotes(settings)) return self;
      const quoted = cardDecision(tweet.quoted, users, settings, index);
      if (quoted.exclude) {
        return { hit: `Quotes a match: ${quoted.exclude}`, decided: true, exclude: `Quotes a match: ${quoted.exclude}` };
      }
      if (quoted.hit) return { hit: `Quotes a match: ${quoted.hit}`, decided: true };
      return mergeDecision(self, quoted);
    }
    default: {
      const _never: never = mode;
      return _never;
    }
  }
}
