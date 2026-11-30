import { setLocalStorageItemWithRecovery } from "@/shared/lib/localStorageQuota";

const COMMUNITY_DESTINATIONS_KEY = "buzz-community-destinations";
let pendingCommunityRestoreId: string | null = null;

export type CommunityDestination =
  | { kind: "home"; pubkey?: string }
  | { kind: "channel"; channelId: string; threadId?: string; pubkey?: string };

type CommunityDestinations = Record<string, CommunityDestination>;

function isCommunityDestination(value: unknown): value is CommunityDestination {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  if (candidate.pubkey !== undefined && typeof candidate.pubkey !== "string") {
    return false;
  }
  if (
    candidate.threadId !== undefined &&
    (typeof candidate.threadId !== "string" || candidate.threadId.length === 0)
  ) {
    return false;
  }
  return (
    candidate.kind === "home" ||
    (candidate.kind === "channel" &&
      typeof candidate.channelId === "string" &&
      candidate.channelId.length > 0)
  );
}

function loadCommunityDestinations(storage: Storage): CommunityDestinations {
  try {
    const raw = storage.getItem(COMMUNITY_DESTINATIONS_KEY);
    if (!raw) {
      return {};
    }

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, CommunityDestination] =>
          isCommunityDestination(entry[1]),
      ),
    );
  } catch {
    return {};
  }
}

function saveCommunityDestinations(
  destinations: CommunityDestinations,
  storage: Storage,
): void {
  const serialized = JSON.stringify(destinations);
  if (typeof window !== "undefined" && storage === window.localStorage) {
    setLocalStorageItemWithRecovery(COMMUNITY_DESTINATIONS_KEY, serialized);
    return;
  }
  storage.setItem(COMMUNITY_DESTINATIONS_KEY, serialized);
}

export function loadCommunityDestination(
  communityId: string,
  storage: Storage = localStorage,
): CommunityDestination | null {
  return loadCommunityDestinations(storage)[communityId] ?? null;
}

export function saveCommunityDestination(
  communityId: string,
  destination: CommunityDestination,
  storage: Storage = localStorage,
): void {
  saveCommunityDestinations(
    { ...loadCommunityDestinations(storage), [communityId]: destination },
    storage,
  );
}

export function removeCommunityDestination(
  communityId: string,
  storage: Storage = localStorage,
): void {
  if (pendingCommunityRestoreId === communityId) {
    pendingCommunityRestoreId = null;
  }
  const destinations = loadCommunityDestinations(storage);
  const keys = Object.keys(destinations).filter(
    (key) => key === communityId || key.startsWith(`${communityId}|`),
  );
  removeCommunityReadingAnchors(communityId, storage);
  if (keys.length === 0) {
    return;
  }
  for (const key of keys) delete destinations[key];
  saveCommunityDestinations(destinations, storage);
}

export function clearCommunityDestinations(
  storage: Storage = localStorage,
): void {
  storage.removeItem(COMMUNITY_DESTINATIONS_KEY);
  storage.removeItem(COMMUNITY_READING_ANCHORS_KEY);
  pendingCommunityRestoreId = null;
}

export function markPendingCommunityRestore(communityId: string): void {
  pendingCommunityRestoreId = communityId;
}

export function consumePendingCommunityRestore(communityId: string): boolean {
  if (pendingCommunityRestoreId !== communityId) {
    return false;
  }
  pendingCommunityRestoreId = null;
  return true;
}

// ── Per-account spot (community + identity) ─────────────────────────────────
// The same destinations map also carries `communityId|pubkey` entries so a
// relaunch restores the exact account's channel and open thread. The legacy
// `communityId` entry is still written for the community-switch path, which
// runs before the target community's identity is known; it is only trusted
// for an account when it carries no pubkey or that account's pubkey.

function spotKey(communityId: string, pubkey: string): string {
  return `${communityId}|${pubkey.toLowerCase()}`;
}

export function saveCommunitySpot(
  communityId: string,
  pubkey: string,
  destination: CommunityDestination,
  storage: Storage = localStorage,
): void {
  const scoped = { ...destination, pubkey: pubkey.toLowerCase() };
  saveCommunityDestinations(
    {
      ...loadCommunityDestinations(storage),
      [communityId]: scoped,
      [spotKey(communityId, pubkey)]: scoped,
    },
    storage,
  );
}

export function loadCommunitySpot(
  communityId: string,
  pubkey: string,
  storage: Storage = localStorage,
): CommunityDestination | null {
  const destinations = loadCommunityDestinations(storage);
  const scoped = destinations[spotKey(communityId, pubkey)];
  if (scoped) return scoped;
  const legacy = destinations[communityId];
  if (!legacy) return null;
  return legacy.pubkey === undefined || legacy.pubkey === pubkey.toLowerCase()
    ? legacy
    : null;
}

// ── Reading anchors ─────────────────────────────────────────────────────────
// A message id plus the row's offset from the viewport top, never pixels of
// the whole list, so a relaunch can re-realize the same row after the
// virtualizer re-measures. `createdAt` lets a deleted or unloaded anchor fall
// back to the nearest surviving message. Bounded per account and overall.

const COMMUNITY_READING_ANCHORS_KEY = "buzz-community-reading-anchors";
const MAX_ANCHOR_CHANNELS = 8;
const MAX_ANCHOR_SCOPES = 16;
const MAX_ANCHOR_NEIGHBORS = 12;

export type PersistedReadingAnchor = {
  id: string;
  offset: number;
  createdAt: number | null;
  neighbors: string[];
};

type AnchorScopes = Record<string, Record<string, PersistedReadingAnchor>>;

function isPersistedReadingAnchor(
  value: unknown,
): value is PersistedReadingAnchor {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    typeof candidate.offset === "number" &&
    Number.isFinite(candidate.offset) &&
    (candidate.createdAt === null ||
      (typeof candidate.createdAt === "number" &&
        Number.isFinite(candidate.createdAt))) &&
    Array.isArray(candidate.neighbors) &&
    candidate.neighbors.every((id) => typeof id === "string")
  );
}

function loadAnchorScopes(storage: Storage): AnchorScopes {
  try {
    const raw = storage.getItem(COMMUNITY_READING_ANCHORS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const scopes: AnchorScopes = {};
    for (const [scope, channels] of Object.entries(parsed)) {
      if (!channels || typeof channels !== "object") continue;
      const valid = Object.entries(channels).filter(
        (entry): entry is [string, PersistedReadingAnchor] =>
          isPersistedReadingAnchor(entry[1]),
      );
      if (valid.length > 0) scopes[scope] = Object.fromEntries(valid);
    }
    return scopes;
  } catch {
    return {};
  }
}

function saveAnchorScopes(scopes: AnchorScopes, storage: Storage): void {
  const serialized = JSON.stringify(scopes);
  if (typeof window !== "undefined" && storage === window.localStorage) {
    setLocalStorageItemWithRecovery(COMMUNITY_READING_ANCHORS_KEY, serialized);
    return;
  }
  try {
    storage.setItem(COMMUNITY_READING_ANCHORS_KEY, serialized);
  } catch {
    // Keep the in-view position only; a relaunch then lands normally.
  }
}

export function loadCommunityReadingAnchor(
  communityId: string,
  pubkey: string,
  channelId: string,
  storage: Storage = localStorage,
): PersistedReadingAnchor | null {
  return (
    loadAnchorScopes(storage)[spotKey(communityId, pubkey)]?.[channelId] ?? null
  );
}

/** `null` means the reader follows the latest message: nothing to restore. */
export function saveCommunityReadingAnchor(
  communityId: string,
  pubkey: string,
  channelId: string,
  anchor: PersistedReadingAnchor | null,
  storage: Storage = localStorage,
): void {
  const scopes = loadAnchorScopes(storage);
  const scope = spotKey(communityId, pubkey);
  const channels = { ...(scopes[scope] ?? {}) };
  delete channels[channelId];
  if (anchor) {
    channels[channelId] = {
      ...anchor,
      neighbors: anchor.neighbors.slice(0, MAX_ANCHOR_NEIGHBORS),
    };
  }
  const ids = Object.keys(channels);
  for (const id of ids.slice(
    0,
    Math.max(0, ids.length - MAX_ANCHOR_CHANNELS),
  )) {
    delete channels[id];
  }
  delete scopes[scope];
  if (Object.keys(channels).length > 0) scopes[scope] = channels;
  const scopeIds = Object.keys(scopes);
  for (const id of scopeIds.slice(
    0,
    Math.max(0, scopeIds.length - MAX_ANCHOR_SCOPES),
  )) {
    delete scopes[id];
  }
  saveAnchorScopes(scopes, storage);
}

function removeCommunityReadingAnchors(
  communityId: string,
  storage: Storage,
): void {
  const scopes = loadAnchorScopes(storage);
  const keys = Object.keys(scopes).filter((key) =>
    key.startsWith(`${communityId}|`),
  );
  if (keys.length === 0) return;
  for (const key of keys) delete scopes[key];
  saveAnchorScopes(scopes, storage);
}
