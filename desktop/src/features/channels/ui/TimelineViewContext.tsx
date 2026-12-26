import * as React from "react";
import { ChannelOrderSelect } from "./ChannelOrderSelect";
import type { TimelineInitiatorView } from "@/features/timeline-initiator/useTimelineInitiator";
import type { ChannelRead } from "./useChannelRead";
import type { TimelineMessage } from "@/features/messages/types";

/** Stable per-channel order setting identities. */
export type ChannelOrderMode = "threads" | "activity" | "timeline";
export type ChannelViewMode = ChannelOrderMode;
const CHANNEL_ORDER_OPTIONS: readonly {
  value: ChannelOrderMode;
  label: string;
  available: boolean;
}[] = [
  { value: "threads", label: "Threads by post time", available: true },
  {
    value: "activity",
    label: "Latest activity",
    available: true,
  },
  { value: "timeline", label: "Timeline", available: true },
];
export const timelinePreferenceKey = (scope: string, channelId: string) =>
  `buzz.channelView.v1:${encodeURIComponent(scope)}:${channelId}`;

/** A local view preference; never changes signed message or thread data. */
export function useChannelViewMode(scope: string, channelId: string | null) {
  const key = timelinePreferenceKey(scope, channelId ?? "none");
  const [preferences, setPreferences] = React.useState<
    Record<string, ChannelViewMode>
  >({});
  let stored: ChannelViewMode = "threads";
  try {
    const saved = globalThis.localStorage?.getItem(key);
    if (saved === "timeline" || saved === "activity") stored = saved;
  } catch {
    /* In-memory switching still works when storage is unavailable. */
  }
  const mode = preferences[key] ?? stored;
  const changeMode = React.useCallback(
    (next: ChannelViewMode) => {
      setPreferences((previous) => ({ ...previous, [key]: next }));
      try {
        globalThis.localStorage?.setItem(key, next);
      } catch {
        /* Best effort. */
      }
    },
    [key],
  );
  return { mode, changeMode };
}

type TimelineView = {
  initiator?: TimelineInitiatorView;
  mode: ChannelViewMode;
  changeMode: (mode: ChannelViewMode) => void;
  messagesById?: ReadonlyMap<string, TimelineMessage>;
  openReply?: (message: TimelineMessage) => void;
  /** Scroll this Timeline to a loaded message and highlight it in place. */
  jumpToMessage?: (id: string, onUnavailable?: () => void) => void;
  loadingReplies?: boolean;
  channelRead?: ChannelRead;
  onRepliesRevealed?: (messages: TimelineMessage[], rootId?: string) => void;
};
export const TimelineViewContext = React.createContext<TimelineView>({
  mode: "threads",
  changeMode: () => {},
});
export const useTimelineView = () => React.useContext(TimelineViewContext);

/** One opt-in order setting; post-time Threads remains the default. */
export function ChannelOrderSetting({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { mode, changeMode } = useTimelineView();
  return (
    <ChannelOrderSelect
      compact={compact}
      label="Order"
      onChange={changeMode}
      options={CHANNEL_ORDER_OPTIONS}
      value={mode}
    />
  );
}
