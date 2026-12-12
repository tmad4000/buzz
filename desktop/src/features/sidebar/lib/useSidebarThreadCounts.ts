import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";

import { parseLiveThreadSummary } from "@/features/messages/lib/channelWindowResponse";
import { relayClient } from "@/shared/api/relayClient";
import { KIND_CHANNEL_THREAD_SUMMARY } from "@/shared/constants/kinds";
import type { SidebarThreadPin } from "./sidebarThreadPins";
import { cachedThreadDescendantCount } from "./useSidebarThreadPins";

/** Live summary subscriptions are per channel; bound how many we hold. */
export const MAX_THREAD_COUNT_CHANNELS = 20;

/**
 * Keep pinned threads' descendant counts current from relay thread summaries
 * (kind 39005): the cached channel window (page summaries plus live overlays,
 * when that channel has been loaded) and a live summary subscription per
 * pinned channel. Read-only: it never marks anything read; `openThreadId` is
 * the thread the user is viewing, whose pin baseline follows its count.
 */
export function useSidebarThreadCounts({
  pins,
  openThreadId,
  observe,
  markSeen,
}: {
  pins: readonly SidebarThreadPin[];
  openThreadId: string | null;
  observe: (
    id: string,
    descendantCount: number,
    open: boolean,
    live: boolean,
  ) => void;
  markSeen: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const latest = React.useRef({ pins, openThreadId, observe });
  latest.current = { pins, openThreadId, observe };

  const channelIds = React.useMemo(
    () =>
      [...new Set(pins.map((pin) => pin.channelId))].slice(
        0,
        MAX_THREAD_COUNT_CHANNELS,
      ),
    [pins],
  );
  const channelKey = channelIds.join("\n");

  // Viewing a pinned thread catches its baseline up.
  React.useEffect(() => {
    if (openThreadId) markSeen(openThreadId);
  }, [markSeen, openThreadId]);

  // Cached channel windows: read once, then on every window-store update.
  React.useEffect(() => {
    const channels = new Set(channelKey ? channelKey.split("\n") : []);
    const readChannel = (channelId: string) => {
      const current = latest.current;
      for (const pin of current.pins) {
        if (pin.channelId !== channelId) continue;
        const count = cachedThreadDescendantCount(
          queryClient,
          channelId,
          pin.id,
        );
        if (count !== null)
          current.observe(
            pin.id,
            count,
            pin.id === current.openThreadId,
            false,
          );
      }
    };
    for (const channelId of channels) readChannel(channelId);
    return queryClient.getQueryCache().subscribe((event) => {
      const [scope, channelId] = event.query.queryKey as [unknown, unknown];
      if (
        event.type === "updated" &&
        scope === "channel-window" &&
        typeof channelId === "string" &&
        channels.has(channelId)
      )
        readChannel(channelId);
    });
  }, [channelKey, queryClient]);

  // Live relay-signed summaries for every pinned channel, starting now.
  React.useEffect(() => {
    if (!channelKey) return;
    let disposed = false;
    const disposers: Array<() => Promise<void>> = [];
    const since = Math.floor(Date.now() / 1_000);
    for (const channelId of channelKey.split("\n")) {
      relayClient
        .subscribeLive(
          {
            kinds: [KIND_CHANNEL_THREAD_SUMMARY],
            "#h": [channelId],
            limit: 100,
            since,
          },
          (event) => {
            if (disposed) return;
            const parsed = parseLiveThreadSummary(event);
            if (!parsed) return;
            const current = latest.current;
            if (!current.pins.some((pin) => pin.id === parsed.rootId)) return;
            current.observe(
              parsed.rootId,
              parsed.live.summary.descendantCount,
              parsed.rootId === current.openThreadId,
              true,
            );
          },
        )
        .then(
          (dispose) => {
            if (disposed) void dispose();
            else disposers.push(dispose);
          },
          (error) => {
            // Counts then come only from cached windows; nothing is marked read.
            console.warn(
              "Pinned thread summaries unavailable",
              channelId,
              error,
            );
          },
        );
    }
    return () => {
      disposed = true;
      for (const dispose of disposers) void dispose();
    };
  }, [channelKey]);
}
