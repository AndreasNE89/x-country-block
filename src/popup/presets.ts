import { t } from "../shared/i18n.ts";
import { MAX_PRESETS, normalizePresetName } from "../shared/settings.ts";
import type { FilterPreset, Settings } from "../shared/types.ts";

export type SavePresetResult =
  | { ok: true; preset: FilterPreset; presets: FilterPreset[]; updated: boolean }
  | { ok: false; error: string };

function makePresetId(now: number, existingIds: Set<string>): string {
  const base = `p_${now.toString(36)}`;
  if (!existingIds.has(base)) return base;
  for (let i = 1; i < 100; i += 1) {
    const candidate = `${base}_${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${base}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Capture current filter picks, mode, and rules into a portable preset object. */
export function presetFromSettings(settings: Settings, name: string, id: string): FilterPreset {
  return {
    id,
    name,
    filterMode: settings.filterMode,
    markOnly: settings.markOnly,
    hiddenCountryCodes: [...settings.hiddenCountryCodes],
    hiddenLanguageCodes: [...settings.hiddenLanguageCodes],
    hiddenRegionIds: [...settings.hiddenRegionIds],
    matchLogic: settings.matchLogic,
    exemptFollowing: settings.exemptFollowing,
    enabledSurfaces: [...settings.enabledSurfaces],
    filterQuotes: settings.filterQuotes,
    filterReposts: settings.filterReposts,
    filterInaccurateLocation: settings.filterInaccurateLocation,
    filterLocationMismatch: settings.filterLocationMismatch,
  };
}

/**
 * Save current settings as a named preset. If a preset with the same name (case-insensitive)
 * already exists, updates it in place; otherwise appends up to MAX_PRESETS.
 */
export function savePreset(
  settings: Settings,
  rawName: string,
  now = Date.now(),
): SavePresetResult {
  const name = normalizePresetName(rawName);
  if (!name) return { ok: false, error: t("errPresetName") };
  const lower = name.toLowerCase();
  const existingIdx = settings.presets.findIndex((p) => p.name.toLowerCase() === lower);
  if (existingIdx >= 0) {
    const existing = settings.presets[existingIdx]!;
    const preset = presetFromSettings(settings, name, existing.id);
    const presets = settings.presets.map((item, idx) => (idx === existingIdx ? preset : item));
    return { ok: true, preset, presets, updated: true };
  }
  if (settings.presets.length >= MAX_PRESETS) {
    return { ok: false, error: t("errPresetLimit", MAX_PRESETS) };
  }
  const id = makePresetId(now, new Set(settings.presets.map((p) => p.id)));
  const preset = presetFromSettings(settings, name, id);
  return { ok: true, preset, presets: [...settings.presets, preset], updated: false };
}

/** Storage patch that switches Tamis cleanly to the chosen preset without clobbering other presets. */
export function applyPresetPatch(preset: FilterPreset): Record<string, unknown> {
  return {
    filterMode: preset.filterMode,
    markOnly: preset.markOnly,
    hiddenCountryCodes: [...preset.hiddenCountryCodes],
    hiddenLanguageCodes: [...preset.hiddenLanguageCodes],
    hiddenRegionIds: [...preset.hiddenRegionIds],
    matchLogic: preset.matchLogic,
    exemptFollowing: preset.exemptFollowing,
    enabledSurfaces: [...preset.enabledSurfaces],
    filterQuotes: preset.filterQuotes,
    filterReposts: preset.filterReposts,
    filterInaccurateLocation: preset.filterInaccurateLocation,
    filterLocationMismatch: preset.filterLocationMismatch,
    activePresetId: preset.id,
  };
}

export function removePreset(
  presets: readonly FilterPreset[],
  id: string,
  activePresetId: string | null,
): { presets: FilterPreset[]; activePresetId: string | null } {
  const next = presets.filter((item) => item.id !== id);
  return {
    presets: next,
    activePresetId: activePresetId === id ? null : activePresetId,
  };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((item) => set.has(item));
}

/** True when current settings still match the saved preset snapshot. */
export function presetMatchesSettings(preset: FilterPreset, settings: Settings): boolean {
  return (
    preset.filterMode === settings.filterMode &&
    preset.markOnly === settings.markOnly &&
    preset.matchLogic === settings.matchLogic &&
    preset.exemptFollowing === settings.exemptFollowing &&
    preset.filterQuotes === settings.filterQuotes &&
    preset.filterReposts === settings.filterReposts &&
    preset.filterInaccurateLocation === settings.filterInaccurateLocation &&
    preset.filterLocationMismatch === settings.filterLocationMismatch &&
    sameSet(preset.hiddenCountryCodes, settings.hiddenCountryCodes) &&
    sameSet(preset.hiddenLanguageCodes, settings.hiddenLanguageCodes) &&
    sameSet(preset.hiddenRegionIds, settings.hiddenRegionIds) &&
    sameSet(preset.enabledSurfaces, settings.enabledSurfaces)
  );
}
