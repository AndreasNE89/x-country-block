import type { UserRecord } from "./types.ts";

/** A saved account row expires when it has not been refreshed for this long. */
export const USER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A row seen again after this long is saved again, so accounts still in view do not expire. */
export const USER_REFRESH_MS = 24 * 60 * 60 * 1000;
/** Most rows kept in chrome.storage.local "userCache". */
export const PERSIST_LIMIT = 5_000;

/** A user row as kept in memory and in storage: seenAt is when it was last worth saving. */
export type StoredUser = UserRecord & { seenAt: number };

/** Only rows that can decide a location or location-accuracy match are worth saving. */
export function hasLocationSignal(user: UserRecord): boolean {
  return Boolean(user.location || user.basedIn || user.connectedVia) || user.locationAccurate === false;
}

/**
 * Merge a newer sighting over an older one. Fields the newer one carries win; missing (null)
 * fields keep the old value. An empty location is a value: X sent it blank, so it was cleared.
 * `following` is kept in memory only and stripped before persisting to chrome.storage.local.
 */
export function mergeUser(prev: UserRecord | undefined, next: UserRecord): UserRecord {
  const merged: UserRecord = {
    userId: next.userId,
    screenName: next.screenName ?? prev?.screenName ?? null,
    location: next.location ?? prev?.location ?? null,
    basedIn: next.basedIn ?? prev?.basedIn ?? null,
    connectedVia: next.connectedVia ?? prev?.connectedVia ?? null,
    lang: next.lang ?? prev?.lang ?? null,
    locationAccurate: next.locationAccurate ?? prev?.locationAccurate ?? null,
  };
  const following = next.following ?? prev?.following;
  if (typeof following === "boolean") merged.following = following;
  return merged;
}

/** Drop per-tab volatile fields (`following`) so `userCache` stores strictly public profile data. */
export function stripVolatileUser(row: StoredUser): StoredUser {
  if (!("following" in row)) return row;
  const { following: _drop, ...clean } = row;
  return clean;
}

function sameFields(a: UserRecord, b: UserRecord): boolean {
  return (
    a.screenName === b.screenName &&
    a.location === b.location &&
    a.basedIn === b.basedIn &&
    a.connectedVia === b.connectedVia &&
    a.lang === b.lang &&
    (a.locationAccurate ?? null) === (b.locationAccurate ?? null)
  );
}

function isHandleKey(userId: string): boolean {
  return userId.startsWith("@");
}

/**
 * Merge a sighting into the cache. Returns the merged row when it is worth saving (new, a field
 * changed, or last saved more than USER_REFRESH_MS ago), otherwise null.
 */
export class UserCache {
  private readonly rows = new Map<string, StoredUser>();
  private readonly names = new Map<string, string>();

  constructor(private readonly limit: number) {}

  get size(): number {
    return this.rows.size;
  }

  get(id: string): StoredUser | undefined {
    const row = this.rows.get(id);
    if (!row) return undefined;
    this.rows.delete(id);
    this.rows.set(id, row);
    return row;
  }

  peek(id: string): StoredUser | undefined {
    return this.rows.get(id);
  }

  byScreenName(name: string): StoredUser | undefined {
    const id = this.names.get(name.toLowerCase());
    return id ? this.rows.get(id) : undefined;
  }

  /**
   * Merge a sighting into the cache. Returns the merged row when it is worth saving (new, a field
   * changed, or last saved more than USER_REFRESH_MS ago), otherwise null.
   */
  put(user: UserRecord, now: number): StoredUser | null {
    const canonical = this.resolveCanonical(user);
    const prev = canonical.prev;
    const merged = mergeUser(prev, canonical.next);
    const worthSaving = !prev || !sameFields(prev, merged) || now - prev.seenAt >= USER_REFRESH_MS;
    const row: StoredUser = { ...merged, seenAt: worthSaving || !prev ? now : prev.seenAt };
    if (canonical.replacedId) this.rows.delete(canonical.replacedId);
    this.insert(row);
    this.evict();
    return worthSaving ? stripVolatileUser(row) : null;
  }

  /**
   * Take in rows another tab saved (storage.onChanged). A row is used only when it was saved
   * after the one in memory, and then its fields win; it keeps its own seenAt, so it is not
   * reported as worth saving again. Returns true when any field changed.
   */
  absorb(stored: StoredUser[]): boolean {
    let changed = false;
    for (const row of stored) {
      const canonical = this.resolveCanonical(row);
      const prev = canonical.prev;
      if (prev && !canonical.replacedId && prev.seenAt >= row.seenAt) continue;
      const merged: StoredUser = {
        ...mergeUser(prev, canonical.next),
        seenAt: prev ? Math.max(prev.seenAt, row.seenAt) : row.seenAt,
      };
      if (!prev || canonical.replacedId || !sameFields(prev, merged)) changed = true;
      if (canonical.replacedId) this.rows.delete(canonical.replacedId);
      this.insert(merged);
    }
    this.evict();
    return changed;
  }

  /** Add stored rows. Rows already in memory are fresher, so their fields win. */
  load(stored: StoredUser[]): void {
    const current = [...this.rows.values()];
    this.rows.clear();
    this.names.clear();
    const sorted = [...stored].sort((a, b) => a.seenAt - b.seenAt);
    for (const row of sorted) {
      const canonical = this.resolveCanonical(row);
      if (canonical.replacedId) this.rows.delete(canonical.replacedId);
      const merged = mergeUser(canonical.prev, canonical.next);
      this.insert({ ...merged, seenAt: canonical.prev ? Math.max(canonical.prev.seenAt, row.seenAt) : row.seenAt });
    }
    for (const row of current) {
      const canonical = this.resolveCanonical(row);
      if (canonical.replacedId) this.rows.delete(canonical.replacedId);
      const prev = canonical.prev;
      this.insert(
        prev
          ? { ...mergeUser(prev, canonical.next), seenAt: Math.max(prev.seenAt, row.seenAt) }
          : { ...canonical.next, seenAt: row.seenAt },
      );
    }
    this.evict();
  }

  private resolveCanonical(incoming: UserRecord): {
    prev: StoredUser | undefined;
    next: UserRecord;
    replacedId: string | null;
  } {
    const direct = this.rows.get(incoming.userId);
    const handle = (incoming.screenName ?? (isHandleKey(incoming.userId) ? incoming.userId.slice(1) : null))?.toLowerCase();
    const byNameId = handle ? this.names.get(handle) : undefined;
    const byName = byNameId ? this.rows.get(byNameId) : undefined;
    if (isHandleKey(incoming.userId) && byName && !isHandleKey(byName.userId)) {
      return { prev: byName, next: { ...incoming, userId: byName.userId }, replacedId: null };
    }
    if (!isHandleKey(incoming.userId) && byName && isHandleKey(byName.userId)) {
      const base = direct ? { ...mergeUser(byName, direct), seenAt: Math.max(byName.seenAt, direct.seenAt) } : byName;
      return { prev: base, next: incoming, replacedId: byName.userId };
    }
    return { prev: direct, next: incoming, replacedId: null };
  }

  /** Oldest first. */
  dump(): StoredUser[] {
    return [...this.rows.values()];
  }

  private insert(row: StoredUser): void {
    const prev = this.rows.get(row.userId);
    if (prev?.screenName && prev.screenName.toLowerCase() !== row.screenName?.toLowerCase()) {
      this.dropName(prev);
    }
    this.rows.delete(row.userId);
    this.rows.set(row.userId, row);
    if (row.screenName) this.names.set(row.screenName.toLowerCase(), row.userId);
  }

  private evict(): void {
    while (this.rows.size > this.limit) {
      const oldest = this.rows.keys().next();
      if (oldest.done) return;
      const row = this.rows.get(oldest.value);
      this.rows.delete(oldest.value);
      if (row) this.dropName(row);
    }
  }

  private dropName(row: StoredUser): void {
    if (!row.screenName) return;
    const key = row.screenName.toLowerCase();
    if (this.names.get(key) === row.userId) this.names.delete(key);
  }
}

/**
 * Merge this tab's fresh rows into the stored copy (other tabs write it too). Per user the most
 * recently seen row wins field by field. Drops expired rows and rows without a location signal,
 * and keeps the `limit` most recently seen.
 */
export function mergeStoredRows(
  stored: StoredUser[],
  fresh: StoredUser[],
  now: number,
  limit = PERSIST_LIMIT,
  ttlMs = USER_TTL_MS,
): StoredUser[] {
  const byId = new Map<string, StoredUser>();
  for (const row of [...stored, ...fresh]) {
    if (now - row.seenAt > ttlMs) continue;
    const prev = byId.get(row.userId);
    if (!prev) {
      byId.set(row.userId, row);
      continue;
    }
    const [older, newer] = prev.seenAt <= row.seenAt ? [prev, row] : [row, prev];
    byId.set(row.userId, { ...mergeUser(older, newer), seenAt: newer.seenAt });
  }
  return [...byId.values()]
    .filter(hasLocationSignal)
    .map(stripVolatileUser)
    .sort((a, b) => a.seenAt - b.seenAt)
    .slice(-limit);
}
