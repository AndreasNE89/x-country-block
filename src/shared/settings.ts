import { normalizeLang } from "./languages.ts";
import { onlyShowAllowed, trialStartedAtFromUnknown } from "./license.ts";
import { REGION_IDS } from "./regions.ts";
import type { FilterMode, FilterPreset, FilterSurface, MatchLogic, Settings } from "./types.ts";

export const ALL_SURFACES: readonly FilterSurface[] = [
  "home",
  "replies",
  "search",
  "notifications",
  "profiles",
];

const SURFACE_SET = new Set<string>(ALL_SURFACES);
export const MAX_PRESETS = 20;
export const MAX_PRESET_NAME = 40;
const PRESET_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Every chrome.storage.local key that parseSettings reads. */
export const SETTINGS_KEYS = [
  "enabled",
  "hiddenCountryCodes",
  "hiddenLanguageCodes",
  "hiddenRegionIds",
  "allowedHandles",
  "markOnly",
  "filterMode",
  "onlyShowPaid",
  "trialStartedAt",
  "exemptFollowing",
  "enabledSurfaces",
  "filterQuotes",
  "filterReposts",
  "matchLogic",
  "filterInaccurateLocation",
  "filterLocationMismatch",
  "presets",
  "activePresetId",
] as const;

export type SettingsKey = (typeof SETTINGS_KEYS)[number];

const HANDLE = /^[a-z0-9_]{1,15}$/;

export function emptySettings(): Settings {
  return {
    enabled: true,
    hiddenCountryCodes: [],
    hiddenLanguageCodes: [],
    hiddenRegionIds: [],
    allowedHandles: [],
    markOnly: false,
    filterMode: "hide",
    onlyShowPaid: false,
    trialStartedAt: null,
    onlyShowUnlocked: false,
    trialExpired: false,
    exemptFollowing: false,
    enabledSurfaces: [...ALL_SURFACES],
    filterQuotes: true,
    filterReposts: true,
    matchLogic: "or",
    filterInaccurateLocation: false,
    filterLocationMismatch: false,
    presets: [],
    activePresetId: null,
  };
}

export function parseSettings(raw: unknown, now = Date.now()): Settings {
  if (!raw || typeof raw !== "object") return emptySettings();
  const obj = raw as Record<string, unknown>;
  const onlyShowPaid = obj.onlyShowPaid === true;
  const trialStartedAt = trialStartedAtFromUnknown(obj.trialStartedAt);
  const onlyShowUnlocked = onlyShowAllowed(onlyShowPaid, trialStartedAt, now);
  const presets = normalizePresets(obj.presets);
  const rawActiveId = typeof obj.activePresetId === "string" ? obj.activePresetId.trim() : "";
  const activePresetId = rawActiveId && presets.some((p) => p.id === rawActiveId) ? rawActiveId : null;
  return {
    enabled: obj.enabled !== false,
    hiddenCountryCodes: normalizeCodes(obj.hiddenCountryCodes, "upper"),
    hiddenLanguageCodes: normalizeLanguageCodes(obj.hiddenLanguageCodes),
    hiddenRegionIds: normalizeRegionIds(obj.hiddenRegionIds),
    allowedHandles: normalizeHandles(obj.allowedHandles),
    markOnly: obj.markOnly === true,
    filterMode: parseFilterMode(obj.filterMode),
    onlyShowPaid,
    trialStartedAt,
    onlyShowUnlocked,
    trialExpired: !onlyShowUnlocked && trialStartedAt !== null,
    exemptFollowing: obj.exemptFollowing === true,
    enabledSurfaces: normalizeSurfaces(obj.enabledSurfaces),
    filterQuotes: obj.filterQuotes !== false,
    filterReposts: obj.filterReposts !== false,
    matchLogic: parseMatchLogic(obj.matchLogic),
    filterInaccurateLocation: obj.filterInaccurateLocation === true,
    filterLocationMismatch: obj.filterLocationMismatch === true,
    presets,
    activePresetId,
  };
}

/** Whether Tamis Pro features are currently unlocked (paid or active 7-day trial). */
export function proUnlocked(settings: Settings): boolean {
  return settings.onlyShowUnlocked;
}

export function effectiveExemptFollowing(settings: Settings): boolean {
  return settings.onlyShowUnlocked && settings.exemptFollowing;
}

export function effectiveMatchLogic(settings: Settings): MatchLogic {
  return settings.onlyShowUnlocked ? settings.matchLogic : "or";
}

export function effectiveFilterQuotes(settings: Settings): boolean {
  return settings.onlyShowUnlocked ? settings.filterQuotes : true;
}

export function effectiveFilterReposts(settings: Settings): boolean {
  return settings.onlyShowUnlocked ? settings.filterReposts : true;
}

export function effectiveFilterInaccurateLocation(settings: Settings): boolean {
  return settings.onlyShowUnlocked && settings.filterInaccurateLocation;
}

export function effectiveFilterLocationMismatch(settings: Settings): boolean {
  return settings.onlyShowUnlocked && settings.filterLocationMismatch;
}

export function hasStandaloneIntegrityFilter(settings: Settings): boolean {
  return effectiveFilterInaccurateLocation(settings) || effectiveFilterLocationMismatch(settings);
}

export function surfaceEnabled(settings: Settings, surface: FilterSurface | null): boolean {
  if (!surface || !settings.onlyShowUnlocked) return true;
  return settings.enabledSurfaces.includes(surface);
}

/** True when any Pro feature beyond default Hide/Highlight is actively enabled. */
export function hasActiveProFeature(settings: Settings): boolean {
  if (settings.filterMode === "only") return true;
  if (settings.exemptFollowing) return true;
  if (settings.matchLogic === "and") return true;
  if (!settings.filterQuotes || !settings.filterReposts) return true;
  if (settings.filterInaccurateLocation || settings.filterLocationMismatch) return true;
  if (settings.enabledSurfaces.length < ALL_SURFACES.length) return true;
  if (settings.activePresetId !== null) return true;
  return false;
}

/**
 * Whether the content script should hide or mark anything at all.
 * Off when paused, or when "Only show" is selected but locked (trial over):
 * a saved allow-list must never silently turn into a hide-list.
 */
export function filteringActive(settings: Settings): boolean {
  if (!settings.enabled) return false;
  if (settings.filterMode === "only" && !settings.onlyShowUnlocked) return false;
  return true;
}

/** Normalize one handle as typed by a user or read from the DOM. */
export function normalizeHandle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const handle = value.trim().replace(/^@/, "").toLowerCase();
  return HANDLE.test(handle) ? handle : null;
}

function parseFilterMode(value: unknown): FilterMode {
  return value === "only" ? "only" : "hide";
}

function parseMatchLogic(value: unknown): MatchLogic {
  return value === "and" ? "and" : "or";
}

function normalizeSurfaces(value: unknown): FilterSurface[] {
  if (!Array.isArray(value)) return [...ALL_SURFACES];
  const seen = new Set<FilterSurface>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const key = item.trim().toLowerCase();
    if (SURFACE_SET.has(key)) seen.add(key as FilterSurface);
  }
  return ALL_SURFACES.filter((surface) => seen.has(surface));
}

export function normalizePresetName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim().slice(0, MAX_PRESET_NAME);
  return trimmed || null;
}

export function normalizePresets(value: unknown): FilterPreset[] {
  if (!Array.isArray(value)) return [];
  const out: FilterPreset[] = [];
  const ids = new Set<string>();
  for (const raw of value) {
    if (out.length >= MAX_PRESETS) break;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const obj = raw as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const name = normalizePresetName(obj.name);
    if (!id || !PRESET_ID_RE.test(id) || ids.has(id) || !name) continue;
    ids.add(id);
    out.push({
      id,
      name,
      filterMode: parseFilterMode(obj.filterMode),
      markOnly: obj.markOnly === true,
      hiddenCountryCodes: normalizeCodes(obj.hiddenCountryCodes, "upper"),
      hiddenLanguageCodes: normalizeLanguageCodes(obj.hiddenLanguageCodes),
      hiddenRegionIds: normalizeRegionIds(obj.hiddenRegionIds),
      matchLogic: parseMatchLogic(obj.matchLogic),
      exemptFollowing: obj.exemptFollowing === true,
      enabledSurfaces: normalizeSurfaces(obj.enabledSurfaces),
      filterQuotes: obj.filterQuotes !== false,
      filterReposts: obj.filterReposts !== false,
      filterInaccurateLocation: obj.filterInaccurateLocation === true,
      filterLocationMismatch: obj.filterLocationMismatch === true,
    });
  }
  return out;
}

/** Portable settings backup (excludes license, trial, install IDs, and userCache). */
export const BACKUP_FORMAT = "tamis-settings" as const;
export const BACKUP_VERSION = 1 as const;

export type SettingsBackup = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  hiddenCountryCodes: string[];
  hiddenLanguageCodes: string[];
  hiddenRegionIds: string[];
  allowedHandles: string[];
  markOnly: boolean;
  filterMode: FilterMode;
  exemptFollowing: boolean;
  enabledSurfaces: FilterSurface[];
  filterQuotes: boolean;
  filterReposts: boolean;
  matchLogic: MatchLogic;
  filterInaccurateLocation: boolean;
  filterLocationMismatch: boolean;
  presets: FilterPreset[];
  activePresetId: string | null;
};

export function exportSettingsBackup(settings: Settings): SettingsBackup {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    hiddenCountryCodes: [...settings.hiddenCountryCodes],
    hiddenLanguageCodes: [...settings.hiddenLanguageCodes],
    hiddenRegionIds: [...settings.hiddenRegionIds],
    allowedHandles: [...settings.allowedHandles],
    markOnly: settings.markOnly,
    filterMode: settings.filterMode,
    exemptFollowing: settings.exemptFollowing,
    enabledSurfaces: [...settings.enabledSurfaces],
    filterQuotes: settings.filterQuotes,
    filterReposts: settings.filterReposts,
    matchLogic: settings.matchLogic,
    filterInaccurateLocation: settings.filterInaccurateLocation,
    filterLocationMismatch: settings.filterLocationMismatch,
    presets: settings.presets.map((p) => ({
      ...p,
      hiddenCountryCodes: [...p.hiddenCountryCodes],
      hiddenLanguageCodes: [...p.hiddenLanguageCodes],
      hiddenRegionIds: [...p.hiddenRegionIds],
      enabledSurfaces: [...p.enabledSurfaces],
    })),
    activePresetId: settings.activePresetId,
  };
}

export type BackupImportFields = Omit<SettingsBackup, "format" | "version">;

/**
 * Parse and sanitize a local JSON settings backup. Never imports license, trial, session,
 * install ID, or profile cache fields. Returns null on invalid or foreign JSON.
 */
export function parseSettingsBackup(rawText: string): BackupImportFields | null {
  if (typeof rawText !== "string" || rawText.length === 0 || rawText.length > 256_000) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT || obj.version !== BACKUP_VERSION) return null;
  const normalized = parseSettings({
    hiddenCountryCodes: obj.hiddenCountryCodes,
    hiddenLanguageCodes: obj.hiddenLanguageCodes,
    hiddenRegionIds: obj.hiddenRegionIds,
    allowedHandles: obj.allowedHandles,
    markOnly: obj.markOnly,
    filterMode: obj.filterMode,
    exemptFollowing: obj.exemptFollowing,
    enabledSurfaces: obj.enabledSurfaces,
    filterQuotes: obj.filterQuotes,
    filterReposts: obj.filterReposts,
    matchLogic: obj.matchLogic,
    filterInaccurateLocation: obj.filterInaccurateLocation,
    filterLocationMismatch: obj.filterLocationMismatch,
    presets: obj.presets,
    activePresetId: obj.activePresetId,
  });
  return {
    hiddenCountryCodes: normalized.hiddenCountryCodes,
    hiddenLanguageCodes: normalized.hiddenLanguageCodes,
    hiddenRegionIds: normalized.hiddenRegionIds,
    allowedHandles: normalized.allowedHandles,
    markOnly: normalized.markOnly,
    filterMode: normalized.filterMode,
    exemptFollowing: normalized.exemptFollowing,
    enabledSurfaces: normalized.enabledSurfaces,
    filterQuotes: normalized.filterQuotes,
    filterReposts: normalized.filterReposts,
    matchLogic: normalized.matchLogic,
    filterInaccurateLocation: normalized.filterInaccurateLocation,
    filterLocationMismatch: normalized.filterLocationMismatch,
    presets: normalized.presets,
    activePresetId: normalized.activePresetId,
  };
}

function normalizeCodes(value: unknown, caseStyle: "upper" | "lower"): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    out.add(caseStyle === "upper" ? trimmed.toUpperCase() : trimmed.toLowerCase());
  }
  return [...out];
}

/** Canonical codes, so a stored "nb" or "nn" pick becomes "no" (the code X uses). */
function normalizeLanguageCodes(value: unknown): string[] {
  const out = new Set<string>();
  for (const code of normalizeCodes(value, "lower")) {
    const canonical = normalizeLang(code);
    if (canonical) out.add(canonical);
  }
  return [...out];
}

function normalizeRegionIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim().toUpperCase().replace(/-/g, "_");
    if (REGION_IDS.has(id)) out.add(id);
  }
  return [...out];
}

function normalizeHandles(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const item of value) {
    const handle = normalizeHandle(item);
    if (handle) out.add(handle);
  }
  return [...out];
}
