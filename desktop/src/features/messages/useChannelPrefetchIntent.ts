import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { Channel } from "@/shared/api/types";
import { prefetchChannelMessages } from "./hooks";

/** Pointer dwell before a hover counts as intent; a sweep across the sidebar
 *  passes each row in well under this, so it never fans out relay reads. */
export const CHANNEL_PREFETCH_HOVER_MS = 60;

/** 12.4 ships without hover/focus prefetch (12.5 brings it back with its
 *  full fix chain). Off: the row handlers do nothing, so no intent fetch
 *  happens; the paint snapshot and visit persistence are unaffected. */
export const CHANNEL_HOVER_PREFETCH_ENABLED = false;

/**
 * Sidebar-row handlers that warm a channel's timeline on intent: a short
 * pointer or keyboard-focus dwell (arrowing through the list fans out no
 * more than sweeping it with the pointer). The click that follows then opens a
 * channel whose window is already cached, so it paints synchronously.
 */
export function useChannelPrefetchIntent(channel: Channel) {
  const queryClient = useQueryClient();
  const timerRef = React.useRef<number | null>(null);
  const cancel = React.useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  React.useEffect(() => cancel, [cancel]);
  return React.useMemo(() => {
    const schedule = () => {
      cancel();
      if (!CHANNEL_HOVER_PREFETCH_ENABLED) return;
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        prefetchChannelMessages(queryClient, channel);
      }, CHANNEL_PREFETCH_HOVER_MS);
    };
    return {
      onBlur: cancel,
      onFocus: schedule,
      onPointerEnter: schedule,
      onPointerLeave: cancel,
    };
  }, [cancel, channel, queryClient]);
}
