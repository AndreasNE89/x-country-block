// Messages between the popup and the content script in the active X tab.
import type { FilterSurface } from "./types.ts";

export const PING_MSG = "xcb-ping" as const;

export type PingMessage = { type: typeof PING_MSG; preview?: boolean };

/** Local-only per-tab counts used for preview-while-locked Pro hints in the popup. */
export type TabPreview = {
  /** Filtered posts on this tab authored by accounts the viewer follows. */
  followedFiltered: number;
  /** Filtered posts on this tab matched solely through a quoted post in Hide mode. */
  quoteFiltered: number;
  /** Filtered posts on this tab that are reposts in Hide mode. */
  repostFiltered: number;
  /** Visible posts on this tab whose author X flags as location_accurate === false. */
  inaccurateCount: number;
  /** Visible posts on this tab whose bio location country differs from X's Account based in. */
  mismatchCount: number;
  /** Posts on this tab that would be filtered under Place + Language (AND) logic, when both are ticked. */
  andCount: number | null;
  /** Current X surface for the tab, if classified. */
  surface: FilterSurface | null;
};

export type PingResponse = {
  ok: true;
  /** Posts currently hidden or marked on this page. */
  count: number;
  /** Content script build version, from the manifest. */
  version: string;
  /** Optional live preview snapshot when requested with `{ preview: true }`. */
  preview?: TabPreview;
};

const SURFACES = new Set<string>(["home", "replies", "search", "notifications", "profiles"]);

export function isPingMessage(value: unknown): value is PingMessage {
  return Boolean(value && typeof value === "object" && (value as { type?: unknown }).type === PING_MSG);
}

export function isTabPreview(value: unknown): value is TabPreview {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  const validNum = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  return (
    validNum(obj.followedFiltered) &&
    validNum(obj.quoteFiltered) &&
    validNum(obj.repostFiltered) &&
    (obj.inaccurateCount === undefined || validNum(obj.inaccurateCount)) &&
    (obj.mismatchCount === undefined || validNum(obj.mismatchCount)) &&
    (obj.andCount === null || validNum(obj.andCount)) &&
    (obj.surface === null || (typeof obj.surface === "string" && SURFACES.has(obj.surface)))
  );
}

export function isPingResponse(value: unknown): value is PingResponse {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  if (obj.ok !== true || typeof obj.count !== "number" || typeof obj.version !== "string") return false;
  if (obj.preview !== undefined && !isTabPreview(obj.preview)) return false;
  return true;
}
