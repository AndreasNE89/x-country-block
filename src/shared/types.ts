export const HOOK_SOURCE = "x-country-block" as const;
/**
 * Hook messages carry this, and the content script reads only messages with the same value, so
 * records a hook from an older build posts (Firefox leaves it running in a tab open across an
 * update) are not merged in. Raise it when the records' meaning changes.
 */
export const HOOK_VERSION = 3 as const;
/** Posted once by a hook when it installs, so hooks of earlier builds in the same page stand down. */
export const HOOK_INSTALLED = "hook-installed" as const;
/** Posted by the content script once its window message listener is attached. */
export const HOOK_READY = "content-ready" as const;
/** Posted back over the private MessagePort once the content script binds it. */
export const HOOK_ACK = "hook-ack" as const;
/** Posted over the private MessagePort to request a rate-limited AboutAccountQuery lookup. */
export const HOOK_LOOKUP = "lookup-about" as const;

export type FilterMode = "hide" | "only";

export type MatchLogic = "or" | "and";

export type FilterSurface = "home" | "replies" | "search" | "notifications" | "profiles";

export type FilterPreset = {
  id: string;
  name: string;
  filterMode: FilterMode;
  markOnly: boolean;
  hiddenCountryCodes: string[];
  hiddenLanguageCodes: string[];
  hiddenRegionIds: string[];
  matchLogic: MatchLogic;
  exemptFollowing: boolean;
  enabledSurfaces: FilterSurface[];
  filterQuotes: boolean;
  filterReposts: boolean;
  filterInaccurateLocation: boolean;
  filterLocationMismatch: boolean;
};

export type Settings = {
  /** Master switch. false = paused: nothing hidden or marked, picks kept. */
  enabled: boolean;
  hiddenCountryCodes: string[];
  hiddenLanguageCodes: string[];
  hiddenRegionIds: string[];
  /** Lowercase screen names (no @) that are never hidden or marked. */
  allowedHandles: string[];
  /** "Highlight instead of hide". */
  markOnly: boolean;
  filterMode: FilterMode;
  onlyShowPaid: boolean;
  trialStartedAt: number | null;
  /** Derived: paid, or trial still running. Never read from storage. */
  onlyShowUnlocked: boolean;
  /** Derived: trial was started and has run out, and not paid. */
  trialExpired: boolean;
  /** Pro: automatically keep posts from accounts the viewer follows (in-memory GraphQL flag). */
  exemptFollowing: boolean;
  /** Pro: X surfaces where filtering runs. */
  enabledSurfaces: FilterSurface[];
  /** Pro: whether Hide mode also filters a card because of its quoted post. */
  filterQuotes: boolean;
  /** Pro: whether Hide mode also filters reposts. */
  filterReposts: boolean;
  /** Pro: "or" (any pick) vs "and" (place AND language when both are ticked). */
  matchLogic: MatchLogic;
  /** Pro: filter posts whose author X flags as location_accurate === false (VPN/travel). */
  filterInaccurateLocation: boolean;
  /** Pro: filter posts whose bio location country differs from X's Account based in country. */
  filterLocationMismatch: boolean;
  /** Pro: saved filter presets (separate Hide / Focus configurations). */
  presets: FilterPreset[];
  /** Pro: id of the active preset, if any. */
  activePresetId: string | null;
};

export type UserRecord = {
  userId: string;
  screenName: string | null;
  /** Profile location. "" means X sent it blank (cleared); null means not sent. */
  location: string | null;
  basedIn: string | null;
  connectedVia: string | null;
  lang: string | null;
  /** X's about_profile.location_accurate: false when X says "based in" may be wrong (VPN, travel). */
  locationAccurate?: boolean | null;
  /** Viewer follows this account (passive GraphQL). In-memory per tab ONLY — never persisted. */
  following?: boolean;
};

export type TweetRecord = {
  tweetId: string;
  lang: string | null;
  authorId: string | null;
  place: string | null;
  quoted: TweetRecord | null;
  retweeted: TweetRecord | null;
  /** Quoted post id, also when X only references it (quotedRefResult, quoted_status_id_str). */
  quotedId?: string | null;
  retweetedId?: string | null;
};

export type CountryIndex = {
  names: Map<string, string>;
  iso3: Map<string, string>;
  cities: Map<string, string>;
};

export type ParsedGraphQL = {
  tweets: TweetRecord[];
  users: UserRecord[];
};

export type HookMessage = {
  source: typeof HOOK_SOURCE;
  type: "graphql";
  v: typeof HOOK_VERSION;
  tweets: TweetRecord[];
  users: UserRecord[];
};
