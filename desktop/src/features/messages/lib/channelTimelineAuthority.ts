import type { QueryClient } from "@tanstack/react-query";

import { hasPersistedHydratedChannel } from "./channelHeadCache";
import { channelMessagesKey } from "./messageQueryKeys";

/**
 * Channels whose cached timeline came from an authoritative newest-window
 * fetch (relay page or a hover prefetch) in this client.
 *
 * The timeline loading latch must hold the skeleton over rows that only the
 * live subscription seeded (a near-empty flash), but it must NOT hold it over
 * a timeline this client already loaded once: that is the stale-then-
 * revalidate case, and waiting for the relay there is the channel-switch lag.
 * React Query cannot tell the two apart (both are `setQueryData` successes),
 * so the window fetch records the proof here. The proof dies with the cached
 * rows: when the messages query is evicted the channel is cold again.
 */
/** How long a fetched channel window stays fresh (the timeline query's
 *  staleTime); older windows revalidate on entry. */
export const CHANNEL_MESSAGES_STALE_MS = 5 * 60 * 1_000;

/** Per client: channel id → its latest relay window (sequence, wall time). */
const authoritative = new WeakMap<
  QueryClient,
  Map<string, { sequence: number; at: number }>
>();
/** Per client: channel id → sequence of its latest invalidation (a reconnect
 *  or any other "this window may be behind" signal). */
const invalidations = new WeakMap<QueryClient, Map<string, number>>();
let sequence = 0;
const relayWindowListeners = new Set<() => void>();
const watched = new WeakSet<QueryClient>();

function watchEvictions(queryClient: QueryClient) {
  if (watched.has(queryClient)) return;
  watched.add(queryClient);
  queryClient.getQueryCache().subscribe((event) => {
    const [scope, channelId] = event.query.queryKey;
    if (scope !== "channel-messages" || typeof channelId !== "string") return;
    if (event.type === "removed") {
      authoritative.get(queryClient)?.delete(channelId);
      invalidations.get(queryClient)?.delete(channelId);
      return;
    }
    // Recorded here because a later cache write (a live merge) clears the
    // query's own isInvalidated flag while the gap it signalled remains.
    if (event.type === "updated" && event.action.type === "invalidate") {
      let channels = invalidations.get(queryClient);
      if (!channels) {
        channels = new Map();
        invalidations.set(queryClient, channels);
      }
      sequence += 1;
      channels.set(channelId, sequence);
    }
  });
}

export function markChannelTimelineAuthoritative(
  queryClient: QueryClient,
  channelId: string,
) {
  watchEvictions(queryClient);
  let channels = authoritative.get(queryClient);
  if (!channels) {
    channels = new Map();
    authoritative.set(queryClient, channels);
  }
  sequence += 1;
  channels.set(channelId, { sequence, at: Date.now() });
  for (const listener of relayWindowListeners) listener();
}

/**
 * Sequence number of the channel's latest relay window in this client (0 if
 * none). Only a real relay fetch advances it: a boot-seeded head, a live
 * merge or any other cache write does not.
 */
export function channelRelayWindowStamp(
  queryClient: QueryClient,
  channelId: string,
): number {
  return authoritative.get(queryClient)?.get(channelId)?.sequence ?? 0;
}

/**
 * Does the relay vouch for the channel's cached window right now? Its latest
 * relay window must exist, be younger than the timeline's staleTime by its
 * own fetch time (not the cache's dataUpdatedAt, which live merges move),
 * and not predate an invalidation (a reconnect may have left a gap).
 */
export function isChannelRelayWindowConfirmed(
  queryClient: QueryClient,
  channelId: string,
  now = Date.now(),
): boolean {
  const window = authoritative.get(queryClient)?.get(channelId);
  if (!window) return false;
  if (now - window.at >= CHANNEL_MESSAGES_STALE_MS) return false;
  return (
    (invalidations.get(queryClient)?.get(channelId) ?? 0) < window.sequence
  );
}

export function subscribeChannelRelayWindows(listener: () => void) {
  relayWindowListeners.add(listener);
  return () => {
    relayWindowListeners.delete(listener);
  };
}

export function hasAuthoritativeChannelTimeline(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  if (!authoritative.get(queryClient)?.has(channelId)) return false;
  return (
    (queryClient.getQueryData<unknown[]>(channelMessagesKey(channelId))
      ?.length ?? 0) > 0
  );
}

/**
 * May the loading latch paint this channel's cached rows while it revalidates?
 * True for a persisted head seeded at boot and for a timeline this client
 * already fetched; false for a cold channel (rows only from the live feed).
 */
export function hasPaintableChannelTimeline(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  return (
    hasPersistedHydratedChannel(queryClient, channelId) ||
    hasAuthoritativeChannelTimeline(queryClient, channelId)
  );
}
