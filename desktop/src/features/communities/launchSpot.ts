import type {
  CommunityDestination,
  PersistedReadingAnchor,
} from "./communityNavigationStorage";

/**
 * Where Jacob was, restored once per activation of an account scope
 * (community + identity): on launch, and when switching back to it. Pure decisions live here so they can be tested without the
 * shell; `useLaunchSpotRestore` wires them to the router.
 *
 * Rules:
 * - An explicit navigation (deep link, notification tap, a click) before the
 *   restore runs wins; nothing is restored.
 * - A message target (`?messageId=`) is explicit and never re-anchored.
 * - Landing on neutral Home restores the saved channel/DM and open thread.
 * - Landing on the saved channel already (reload, community-switch pre-route)
 *   only adds the open thread when the route has none.
 * - The reading anchor applies only to the channel the scope landed on.
 * - Restoring scrolls and routes; it never marks anything read.
 */

export type SpotRoute = {
  view: string;
  channelId: string | null;
  threadId: string | null;
  messageId: string | null;
};

export type SpotDecision =
  | { kind: "none"; anchorChannelId: string | null }
  | { kind: "forget" }
  | {
      kind: "navigate";
      channelId: string;
      threadId: string | null;
      anchorChannelId: string;
    };

export function decideSpotRestore({
  explicitNavigation,
  isChannelAvailable,
  route,
  spot,
}: {
  explicitNavigation: boolean;
  isChannelAvailable: (channelId: string) => boolean;
  route: SpotRoute;
  spot: CommunityDestination | null;
}): SpotDecision {
  if (explicitNavigation || route.messageId) {
    return { kind: "none", anchorChannelId: null };
  }
  if (route.view === "home") {
    if (spot?.kind !== "channel") {
      return { kind: "none", anchorChannelId: null };
    }
    if (!isChannelAvailable(spot.channelId)) return { kind: "forget" };
    return {
      kind: "navigate",
      channelId: spot.channelId,
      threadId: spot.threadId ?? null,
      anchorChannelId: spot.channelId,
    };
  }
  if (route.view !== "channel" || !route.channelId) {
    return { kind: "none", anchorChannelId: null };
  }
  if (
    spot?.kind === "channel" &&
    spot.channelId === route.channelId &&
    spot.threadId &&
    !route.threadId
  ) {
    return {
      kind: "navigate",
      channelId: route.channelId,
      threadId: spot.threadId,
      anchorChannelId: route.channelId,
    };
  }
  return { kind: "none", anchorChannelId: route.channelId };
}

/** The destination to remember for a route, or null to keep the last one. */
export function spotForRoute(route: SpotRoute): CommunityDestination | null {
  if (route.view === "home") return { kind: "home" };
  if (route.view === "channel" && route.channelId) {
    return route.threadId
      ? {
          kind: "channel",
          channelId: route.channelId,
          threadId: route.threadId,
        }
      : { kind: "channel", channelId: route.channelId };
  }
  return null;
}

type AnchorMessage = { id: string; createdAt: number };

/**
 * Candidates in preference order: the saved row, its saved neighbours, then
 * the loaded message closest in time (ties prefer the older one). Missing or
 * not-yet-loaded anchors therefore land on the nearest surviving message
 * instead of silently jumping to the newest.
 */
export function readingAnchorCandidates(
  anchor: PersistedReadingAnchor,
  messages: readonly AnchorMessage[],
): string[] {
  const candidates = [anchor.id, ...anchor.neighbors];
  const loaded = new Set(messages.map((message) => message.id));
  if (candidates.some((id) => loaded.has(id))) return candidates;
  if (anchor.createdAt === null || messages.length === 0) return candidates;
  const target = anchor.createdAt;
  let nearest: AnchorMessage | null = null;
  for (const message of messages) {
    if (!nearest) {
      nearest = message;
      continue;
    }
    const distance = Math.abs(message.createdAt - target);
    const best = Math.abs(nearest.createdAt - target);
    if (
      distance < best ||
      (distance === best && message.createdAt < nearest.createdAt)
    ) {
      nearest = message;
    }
  }
  return nearest ? [...candidates, nearest.id] : candidates;
}

// ── Process-local state shared by the shell and the channel timeline ────────

let activeScope: { communityId: string; pubkey: string } | null = null;
let armedAnchor: { scope: string; channelId: string } | null = null;
// The scope whose restore already ran for its current activation.
let restoredActivation: string | null = null;
// A community switch passes through neutral Home; that transitional route
// must not overwrite the outgoing account's remembered spot.
let frozenScope: string | null = null;

function scopeId(communityId: string, pubkey: string): string {
  return `${communityId}|${pubkey.toLowerCase()}`;
}

export function setActiveSpotScope(
  communityId: string | null,
  pubkey: string | null,
): void {
  const next = communityId && pubkey ? { communityId, pubkey } : null;
  const nextId = next ? scopeId(next.communityId, next.pubkey) : null;
  const previousId = activeScope
    ? scopeId(activeScope.communityId, activeScope.pubkey)
    : null;
  activeScope = next;
  if (nextId !== previousId) {
    restoredActivation = null;
    if (frozenScope !== nextId) frozenScope = null;
  }
}

export function getActiveSpotScope(): {
  communityId: string;
  pubkey: string;
} | null {
  return activeScope;
}

/** True once per activation of a scope (launch, or switching back to it). */
export function beginSpotScope(communityId: string, pubkey: string): boolean {
  const id = scopeId(communityId, pubkey);
  if (restoredActivation === id) return false;
  restoredActivation = id;
  return true;
}

export function isSpotScopeSettled(
  communityId: string,
  pubkey: string,
): boolean {
  return restoredActivation === scopeId(communityId, pubkey);
}

/** Called before a community switch navigates the outgoing scope to Home. */
export function freezeActiveSpot(): void {
  frozenScope = activeScope
    ? scopeId(activeScope.communityId, activeScope.pubkey)
    : null;
}

/** Whether a save for this scope/route should be skipped as transitional. */
export function isSpotFrozen(
  communityId: string,
  pubkey: string,
  view: string,
): boolean {
  if (frozenScope !== scopeId(communityId, pubkey)) return false;
  // Opening a channel is a deliberate act: the switch did not happen.
  if (view === "channel") {
    frozenScope = null;
    return false;
  }
  return true;
}

let armedVersion = 0;
const armListeners = new Set<() => void>();

export function armSpotAnchor(
  communityId: string,
  pubkey: string,
  channelId: string | null,
): void {
  armedAnchor = channelId
    ? { scope: scopeId(communityId, pubkey), channelId }
    : null;
  armedVersion += 1;
  for (const listener of armListeners) listener();
}

/**
 * The channel timeline can be ready (cached history) before the shell knows
 * the channel list and arms the anchor, so consumers re-check on each arm.
 */
export function subscribeSpotAnchor(listener: () => void): () => void {
  armListeners.add(listener);
  return () => {
    armListeners.delete(listener);
  };
}

export function getSpotAnchorVersion(): number {
  return armedVersion;
}

/**
 * Until this scope's restore has run and the landed channel consumed its
 * anchor, landing scrolls are not the reader's and must not be saved.
 */
export function isSpotAnchorPending(channelId: string): boolean {
  if (!activeScope) return true;
  const id = scopeId(activeScope.communityId, activeScope.pubkey);
  if (restoredActivation !== id) return true;
  return armedAnchor?.scope === id && armedAnchor.channelId === channelId;
}

/** Whether `channelId` holds the active scope's armed anchor (no consume). */
export function isSpotAnchorArmed(channelId: string): boolean {
  if (!activeScope || !armedAnchor) return false;
  return (
    armedAnchor.channelId === channelId &&
    armedAnchor.scope === scopeId(activeScope.communityId, activeScope.pubkey)
  );
}

/** One-shot: the armed channel's anchor is restored at most once. */
export function consumeSpotAnchor(channelId: string): boolean {
  if (!activeScope || !armedAnchor) return false;
  if (
    armedAnchor.channelId !== channelId ||
    armedAnchor.scope !== scopeId(activeScope.communityId, activeScope.pubkey)
  ) {
    return false;
  }
  armedAnchor = null;
  return true;
}

/** Test-only reset of the process-local state. */
export function resetLaunchSpotStateForTests(): void {
  activeScope = null;
  armedAnchor = null;
  restoredActivation = null;
  frozenScope = null;
}
