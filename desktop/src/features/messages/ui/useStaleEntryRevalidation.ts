import * as React from "react";
import { hashKey, type QueryClient } from "@tanstack/react-query";

import {
  channelRelayWindowStamp,
  isChannelRelayWindowConfirmed,
  subscribeChannelRelayWindows,
} from "../lib/channelTimelineAuthority";
import { channelMessagesKey } from "../lib/messageQueryKeys";

const NEVER_CHANGES = () => () => {};

/**
 * True while a channel entered on cached rows that the relay has not
 * confirmed recently is still waiting for its next relay window (or for that
 * fetch to fail or pause offline).
 *
 * Such rows paint at once, but anything that commits reading state from
 * them, such as the unread landing that settles once, must wait: after a
 * reconnect gap or an app restart the cached window may not hold the newest
 * unread yet. "Confirmed" (isChannelRelayWindowConfirmed) means a real relay
 * window reconciled in this client within the staleTime and after the
 * channel's last invalidation: a boot-seeded head, a live merge or any other
 * cache write never counts. Fresh, relay-fetched entries never wait.
 * Decided once per mount (the timeline remounts per channel).
 *
 * `untilConfirmed` keeps waiting through a failed or paused fetch, for
 * holds that must never act on unconfirmed rows (after-seen reading); the
 * landing instead settles on what it has once there is nothing to wait for.
 */
export function useStaleEntryRevalidation(
  queryClient: QueryClient | null,
  channelId: string | null,
  { untilConfirmed = false }: { untilConfirmed?: boolean } = {},
): boolean {
  const [entry] = React.useState(() => {
    const query =
      queryClient && channelId
        ? queryClient
            .getQueryCache()
            .find({ queryKey: channelMessagesKey(channelId), exact: true })
        : undefined;
    const relayStamp =
      queryClient && channelId
        ? channelRelayWindowStamp(queryClient, channelId)
        : 0;
    const unconfirmed =
      query !== undefined &&
      query.state.data !== undefined &&
      queryClient !== null &&
      channelId !== null &&
      !isChannelRelayWindowConfirmed(queryClient, channelId);
    return {
      key: unconfirmed && channelId ? channelMessagesKey(channelId) : null,
      channelId,
      relayStamp,
      errorAt: query?.state.errorUpdatedAt ?? 0,
    };
  });
  const subscribe = React.useMemo(() => {
    if (!queryClient || !entry.key) return NEVER_CHANGES;
    const hash = hashKey(entry.key);
    return (onChange: () => void) => {
      const stopQuery = queryClient.getQueryCache().subscribe((event) => {
        if (event.query.queryHash === hash) onChange();
      });
      const stopRelay = subscribeChannelRelayWindows(onChange);
      return () => {
        stopQuery();
        stopRelay();
      };
    };
  }, [entry.key, queryClient]);
  const getSnapshot = () => {
    if (!queryClient || !entry.key || !entry.channelId) return false;
    if (
      channelRelayWindowStamp(queryClient, entry.channelId) > entry.relayStamp
    )
      return false;
    if (untilConfirmed) return true;
    const state = queryClient.getQueryState(entry.key);
    // Evicted, failed, or paused offline: there is nothing left to wait for.
    if (!state || state.fetchStatus === "paused") return false;
    return state.errorUpdatedAt <= entry.errorAt;
  };
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * The timeline view rows read, with after-seen reading withheld while
 * `held`: a row's dwell then records nothing, so the read frontier cannot
 * advance across a gap the relay window has yet to fill. Rows resume
 * reporting what they show once the window is confirmed.
 */
export function withSeenHeld<
  View extends { channelRead?: { onSeen?: unknown } | undefined },
>(view: View, held: boolean): View {
  if (!held || !view.channelRead?.onSeen) return view;
  return { ...view, channelRead: { ...view.channelRead, onSeen: undefined } };
}
