// Rate-limited client-side AboutAccountQuery lookup in MAIN world.
// Uses only the active x.com session's own cookies and auth headers captured from X's own GraphQL
// traffic — zero hardcoded tokens, zero third-party servers, strictly sequential with 429 backoff.

const HANDLE_RE = /^[A-Za-z0-9_]{1,20}$/;
const ABOUT_URL_RE = /\/graphql\/([A-Za-z0-9_-]{10,60})\/AboutAccountQuery\b/;
const CHUNK_QUERY_ID_RE =
  /queryId\s*:\s*["']([A-Za-z0-9_-]{15,50})["'][^}]{0,220}operationName\s*:\s*["']AboutAccountQuery["']|operationName\s*:\s*["']AboutAccountQuery["'][^}]{0,220}queryId\s*:\s*["']([A-Za-z0-9_-]{15,50})["']/;

/** Known recent AboutAccountQuery queryIds (used only if live traffic and webpack chunks yield none). */
export const DEFAULT_ABOUT_QUERY_IDS: readonly string[] = [
  "XRqGa7EeokUU5kppkh13EA",
  "3M2SBIjPPDiTvMXkIWTx_w",
];

export const DEFAULT_MIN_INTERVAL_MS = 1_500;
export const WINDOW_MS = 15 * 60 * 1000;
export const MAX_REQUESTS_PER_WINDOW = 35;
export const MAX_QUEUE_SIZE = 40;
const LOW_REMAINING_THRESHOLD = 2;
const RESET_BUFFER_MS = 5_000;

export function readCt0Cookie(cookieStr: string): string | null {
  if (!cookieStr) return null;
  for (const part of cookieStr.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === "ct0") {
      const value = part.slice(eq + 1).trim();
      if (value) return value;
    }
  }
  return null;
}

export function extractAboutQueryId(url: string): string | null {
  return url.match(ABOUT_URL_RE)?.[1] ?? null;
}

/**
 * Read-only scan of X's loaded webpack chunks for AboutAccountQuery's current queryId.
 * Inspects function source strings only — never invokes module factories or mutates globals.
 */
export function discoverQueryIdFromChunks(winObj: unknown): string | null {
  try {
    const chunks = (winObj as { webpackChunk_twitter_responsive_web?: unknown } | null)
      ?.webpackChunk_twitter_responsive_web;
    if (!Array.isArray(chunks)) return null;
    for (const chunk of chunks) {
      if (!Array.isArray(chunk) || !chunk[1] || typeof chunk[1] !== "object") continue;
      const modules = chunk[1] as Record<string, unknown>;
      for (const factory of Object.values(modules)) {
        if (typeof factory !== "function") continue;
        const src = Function.prototype.toString.call(factory);
        if (!src.includes("AboutAccountQuery")) continue;
        const match = src.match(CHUNK_QUERY_ID_RE);
        const found = match?.[1] ?? match?.[2];
        if (found) return found;
      }
    }
  } catch {
    // fail open
  }
  return null;
}

export type AboutLookupDeps = {
  rawFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  origin: string;
  onPayload: (payload: unknown, url: string) => void;
  now?: () => number;
  minIntervalMs?: number;
  initialQueryIds?: readonly string[];
  discoverQueryId?: () => string | null;
  getCookie?: () => string;
  isVisible?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

type CapturedHeaders = {
  authorization: string | null;
  csrf: string | null;
  authType: string;
  activeUser: string;
  clientLang: string | null;
};

export class AboutLookupQueue {
  private readonly now: () => number;
  private readonly minIntervalMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly queue: string[] = [];
  private readonly queued = new Set<string>();
  private readonly attempted = new Set<string>();
  private readonly retried = new Set<string>();
  private readonly deadQueryIds = new Set<string>();
  private readonly queryIds: string[];
  private readonly recentTimestamps: number[] = [];
  private readonly headers: CapturedHeaders = {
    authorization: null,
    csrf: null,
    authType: "OAuth2Session",
    activeUser: "yes",
    clientLang: null,
  };
  private inFlight = false;
  private stopped = false;
  private disabled = false;
  private lastRequestAt = 0;
  private _pausedUntil = 0;
  private timer: unknown = null;
  private discoveredChunkId = false;

  constructor(private readonly deps: AboutLookupDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.minIntervalMs = deps.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.setTimer = deps.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
    this.queryIds = [...(deps.initialQueryIds ?? DEFAULT_ABOUT_QUERY_IDS)];
  }

  get pausedUntil(): number {
    return this._pausedUntil;
  }

  stop(): void {
    this.stopped = true;
    this.queue.length = 0;
    this.queued.clear();
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
  }

  /** Capture live auth headers and AboutAccountQuery hash from X's own GraphQL traffic. */
  captureRequest(url: string, headers?: HeadersInit | Map<string, string> | null): void {
    if (this.stopped) return;
    const liveId = extractAboutQueryId(url);
    if (liveId) this.promoteQueryId(liveId);
    if (headers) {
      const read = (name: string): string | null => {
        if (headers instanceof Map) return headers.get(name) ?? null;
        if (headers instanceof Headers) return headers.get(name);
        if (Array.isArray(headers)) {
          const hit = headers.find(([k]) => k.toLowerCase() === name);
          return hit ? hit[1] : null;
        }
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === name) return v;
        }
        return null;
      };
      const auth = read("authorization");
      if (auth && auth.trim()) this.headers.authorization = auth.trim();
      const csrf = read("x-csrf-token");
      if (csrf && csrf.trim()) this.headers.csrf = csrf.trim();
      const authType = read("x-twitter-auth-type");
      if (authType && authType.trim()) this.headers.authType = authType.trim();
      const activeUser = read("x-twitter-active-user");
      if (activeUser && activeUser.trim()) this.headers.activeUser = activeUser.trim();
      const clientLang = read("x-twitter-client-language");
      if (clientLang && clientLang.trim()) this.headers.clientLang = clientLang.trim();
    }
    this.kick();
  }

  enqueue(screenName: string): void {
    if (this.stopped || this.disabled) return;
    const clean = screenName.trim().replace(/^@/, "");
    if (!HANDLE_RE.test(clean)) return;
    const key = clean.toLowerCase();
    if (this.attempted.has(key) || this.queued.has(key)) return;
    if (this.queue.length >= MAX_QUEUE_SIZE) {
      const dropped = this.queue.shift();
      if (dropped) this.queued.delete(dropped.toLowerCase());
    }
    this.queue.push(clean);
    this.queued.add(key);
    this.kick();
  }

  kick(): void {
    if (this.stopped || this.disabled || this.inFlight || this.queue.length === 0) return;
    if (this.deps.isVisible && !this.deps.isVisible()) return;
    if (!this.authReady()) return;
    const delay = this.nextDelayMs();
    if (delay > 0) {
      this.schedule(delay);
      return;
    }
    void this.runNext();
  }

  private promoteQueryId(id: string): void {
    this.deadQueryIds.delete(id);
    const idx = this.queryIds.indexOf(id);
    if (idx === 0) return;
    if (idx > 0) this.queryIds.splice(idx, 1);
    this.queryIds.unshift(id);
  }

  private activeQueryId(): string | null {
    if (!this.discoveredChunkId && this.deps.discoverQueryId) {
      this.discoveredChunkId = true;
      const discovered = this.deps.discoverQueryId();
      if (discovered && !this.deadQueryIds.has(discovered)) this.promoteQueryId(discovered);
    }
    for (const id of this.queryIds) {
      if (!this.deadQueryIds.has(id)) return id;
    }
    return null;
  }

  private csrfToken(): string | null {
    return this.headers.csrf ?? readCt0Cookie(this.deps.getCookie?.() ?? "");
  }

  private authReady(): boolean {
    return Boolean(this.headers.authorization && this.csrfToken());
  }

  private pruneWindow(now: number): void {
    while (this.recentTimestamps.length > 0 && now - this.recentTimestamps[0]! >= WINDOW_MS) {
      this.recentTimestamps.shift();
    }
  }

  private nextDelayMs(): number {
    const now = this.now();
    this.pruneWindow(now);
    let waitUntil = Math.max(this._pausedUntil, this.lastRequestAt + this.minIntervalMs);
    if (this.recentTimestamps.length >= MAX_REQUESTS_PER_WINDOW) {
      waitUntil = Math.max(waitUntil, this.recentTimestamps[0]! + WINDOW_MS + RESET_BUFFER_MS);
    }
    return Math.max(0, waitUntil - now);
  }

  private schedule(ms: number): void {
    if (this.timer !== null || this.stopped) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.kick();
    }, ms);
  }

  private requeueOnce(handle: string): void {
    const key = handle.toLowerCase();
    if (this.retried.has(key) || this.queued.has(key)) return;
    this.retried.add(key);
    this.attempted.delete(key);
    this.queue.unshift(handle);
    this.queued.add(key);
  }

  private pauseFromResetHeader(res: Response, fallbackMs: number): void {
    const now = this.now();
    const rawReset = res.headers.get("x-rate-limit-reset");
    const resetSec = rawReset ? Number(rawReset) : Number.NaN;
    const until =
      Number.isFinite(resetSec) && resetSec * 1000 > now
        ? resetSec * 1000 + RESET_BUFFER_MS
        : now + fallbackMs;
    this._pausedUntil = Math.max(this._pausedUntil, until);
  }

  private async runNext(): Promise<void> {
    if (this.stopped || this.disabled || this.inFlight) return;
    const queryId = this.activeQueryId();
    if (!queryId) {
      this.disabled = true;
      return;
    }
    const auth = this.headers.authorization;
    const csrf = this.csrfToken();
    if (!auth || !csrf) return;
    const handle = this.queue.shift();
    if (!handle) return;
    const key = handle.toLowerCase();
    this.queued.delete(key);
    this.attempted.add(key);

    this.inFlight = true;
    const startedAt = this.now();
    this.lastRequestAt = startedAt;
    this.recentTimestamps.push(startedAt);

    const url = `${this.deps.origin}/i/api/graphql/${queryId}/AboutAccountQuery?variables=${encodeURIComponent(
      JSON.stringify({ screenName: handle }),
    )}`;
    const reqHeaders: Record<string, string> = {
      authorization: auth,
      "x-csrf-token": csrf,
      "x-twitter-auth-type": this.headers.authType,
      "x-twitter-active-user": this.headers.activeUser,
      accept: "*/*",
    };
    if (this.headers.clientLang) reqHeaders["x-twitter-client-language"] = this.headers.clientLang;

    try {
      const res = await this.deps.rawFetch(url, {
        method: "GET",
        credentials: "include",
        headers: reqHeaders,
      });
      if (this.stopped) return;

      const remainingRaw = res.headers.get("x-rate-limit-remaining");
      const remaining = remainingRaw !== null ? Number(remainingRaw) : Number.NaN;
      if (Number.isFinite(remaining) && remaining <= LOW_REMAINING_THRESHOLD) {
        this.pauseFromResetHeader(res, WINDOW_MS);
      }

      if (res.status === 429) {
        this.pauseFromResetHeader(res, WINDOW_MS);
        this.requeueOnce(handle);
        return;
      }
      if (res.status === 401 || res.status === 403) {
        this.disabled = true;
        return;
      }
      if (res.status === 404 || res.status === 400) {
        this.deadQueryIds.add(queryId);
        if (this.activeQueryId()) this.requeueOnce(handle);
        else this.disabled = true;
        return;
      }
      if (!res.ok) return;

      const ct = res.headers.get("content-type") ?? "";
      if (!ct.includes("json")) return;
      const json: unknown = await res.json();
      if (!this.stopped) this.deps.onPayload(json, url);
    } catch {
      // fail open on transient network error
    } finally {
      this.inFlight = false;
      if (!this.stopped && !this.disabled && this.queue.length > 0) this.kick();
    }
  }
}
