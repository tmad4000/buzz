import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import {
  channelWindowHasMore,
  type ChannelWindowStore,
  flattenChannelWindowEvents,
} from "@/features/messages/lib/channelWindowStore";
import { channelWindowKey } from "@/features/messages/lib/messageQueryKeys";
import type { MessageTimelineHandle } from "@/features/messages/ui/MessageTimeline";

/** Older-history fetches a quote jump may start (each loads one or more windows). */
export const JUMP_MAX_OLDER_PAGES = 40;
/**
 * How long to wait for one step: a page another older-history pass owns, or a
 * fetched row to become reachable in the rendered timeline. Matches the settle
 * gate's hold deadline (useSettleGatedPrependMessages SETTLE_HOLD_DEADLINE_MS).
 */
export const JUMP_STEP_WAIT_MS = 4_000;
/** Fetches that leave the store unchanged before the search gives up. */
const MAX_STALLED_FETCHES = 2;
/**
 * Searches restarted after the loaded original drops out again: a newest-window
 * refresh (subscribe settle / reconnect) replaces the store with page zero.
 */
const MAX_SEARCH_RESTARTS = 2;
const POLL_MS = 50;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Jump to a message in the Timeline even when it is older than what is
 * loaded. Pages older history until the message is in the channel's window
 * store (read from the query cache, not from rendered props), then runs the
 * in-place jump (it scrolls the virtual list by index and highlights). The
 * timeline may hold a fetched prepend until the scroller rests, so an
 * unavailable result is retried until the settle gate's deadline. Falls back
 * to `onUnavailable` only when history is exhausted, the fetch cap is reached,
 * fetches stop making progress, or the row never becomes reachable. A
 * newest-window refresh (subscribe settle / reconnect) can replace the store
 * with page zero after the original loaded; the search then restarts (at most
 * twice). Waits use
 * timers, not animation frames. A newer jump or a channel change abandons an
 * older search (generation fence).
 */
export function useJumpToEarlierMessage({
  channelId,
  fetchOlder,
  jump,
  timelineRef,
  loadedMessages,
  stepWaitMs = JUMP_STEP_WAIT_MS,
}: {
  channelId: string | null;
  /** Absent when this surface cannot page (then only loaded rows jump). */
  fetchOlder?: () => Promise<void>;
  jump: (id: string, onUnavailable?: () => void) => void;
  timelineRef: React.RefObject<MessageTimelineHandle | null>;
  /** Rows the Timeline already has (window rows and loaded reply subtrees). */
  loadedMessages?: ReadonlyMap<string, unknown>;
  /** Test seam; production uses the settle gate's deadline. */
  stepWaitMs?: number;
}) {
  const client = useQueryClient();
  const loaded = React.useRef(loadedMessages);
  loaded.current = loadedMessages;
  const generation = React.useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a channel change abandons the old channel's search.
  React.useEffect(
    () => () => {
      generation.current += 1;
    },
    [channelId],
  );

  return React.useCallback(
    (id: string, onUnavailable?: () => void) => {
      const run = ++generation.current;
      const current = () => run === generation.current;
      const store = () =>
        channelId
          ? client.getQueryData<ChannelWindowStore>(channelWindowKey(channelId))
          : undefined;
      const inStore = () => {
        const value = store();
        return Boolean(
          value &&
            flattenChannelWindowEvents(value).some((event) => event.id === id),
        );
      };
      const mounted = () =>
        Boolean(
          timelineRef.current
            ?.getReadingContainer()
            ?.querySelector(`[data-message-id="${CSS.escape(id)}"]`),
        );
      const listed = () => inStore() || Boolean(loaded.current?.has(id));
      const canPage = Boolean(channelId && fetchOlder);
      const storeMoved = async (before: ChannelWindowStore) => {
        for (
          let waited = 0;
          store() === before && waited < stepWaitMs;
          waited += POLL_MS
        ) {
          await sleep(POLL_MS);
          if (!current()) return false;
        }
        return current();
      };
      // The in-place jump reaches any rendered row (virtual scroll by index);
      // a prepend the timeline still holds makes it report unavailable, so
      // retry until the settle gate's deadline before falling back. If the
      // original dropped out of the data meanwhile (a newest-window refresh
      // replaced the store), search again instead.
      const jumpWhenReachable = (restartsLeft: number) => {
        const deadline = Date.now() + stepWaitMs;
        const attempt = () => {
          if (!current()) return;
          // Already gone from the data: restart now rather than after the
          // in-place jump's own retry window reports unavailable.
          if (!listed() && !mounted() && canPage && restartsLeft > 0) {
            void search(restartsLeft - 1);
            return;
          }
          jump(id, () => {
            if (!current()) return;
            if (!listed() && !mounted() && canPage && restartsLeft > 0)
              void search(restartsLeft - 1);
            else if (Date.now() < deadline)
              void sleep(POLL_MS * 4).then(attempt);
            else onUnavailable?.();
          });
        };
        attempt();
      };
      const search = async (restartsLeft: number) => {
        let stalled = 0;
        for (let page = 0; !listed(); page += 1) {
          const before = store();
          if (
            !fetchOlder ||
            page >= JUMP_MAX_OLDER_PAGES ||
            !before ||
            !channelWindowHasMore(before)
          ) {
            if (current()) onUnavailable?.();
            return;
          }
          await fetchOlder();
          if (!current()) return;
          // When another older-history pass owned the fetch, fetchOlder
          // returns at once; wait for that pass to move the store.
          if (!(await storeMoved(before))) return;
          // fetchOlder swallows errors: a fetch that never moves the store
          // counts as stalled, and repeated stalls end the search.
          if (store() === before && ++stalled >= MAX_STALLED_FETCHES) {
            onUnavailable?.();
            return;
          }
        }
        jumpWhenReachable(restartsLeft);
      };
      if (mounted() || listed() || !canPage) {
        jumpWhenReachable(MAX_SEARCH_RESTARTS);
        return;
      }
      void search(MAX_SEARCH_RESTARTS);
    },
    [channelId, client, fetchOlder, jump, stepWaitMs, timelineRef],
  );
}
