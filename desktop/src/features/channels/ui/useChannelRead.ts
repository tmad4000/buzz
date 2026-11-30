import * as React from "react";
import { useAppShell } from "@/app/AppShellContext";
import { useConversationReadAdmission } from "@/features/conversations/ConversationViewContext";
import type { TimelineMessage } from "@/features/messages/types";
import { isMarkReadShortcut } from "@/features/messages/ui/useVisibleThreadReplies";
import { isBroadcastReply } from "@/features/messages/lib/threading";
import { isConversationalUnreadKind } from "@/shared/constants/kinds";
import { advanceSeenFrontier } from "../readState/seenFrontier";

/** Surfaces that own their keys; Shift+U there is never a channel command. */
const OWNS_KEYS =
  'textarea, input, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-testid="message-thread-panel"], [data-testid="inline-thread-replies"]';

export type ChannelRead = {
  /** Read state has settled, so an unread position can be trusted. */
  ready: boolean;
  /** False while unread messages may still sit in an unloaded page. */
  reachesPosition: boolean;
  /** The reader has a position here to return to. */
  hasPosition: boolean;
  markRead: () => void;
  /** Opt-in mode only: a top-level message was displayed long enough. */
  onSeen?: (messages: TimelineMessage[]) => void;
};

/** Thread replies also sent to the channel count as channel messages. */
export function isChannelRow(
  message: Pick<TimelineMessage, "parentId" | "tags">,
): boolean {
  return !message.parentId || isBroadcastReply(message.tags ?? []);
}

/**
 * Every way an open channel's unread state can clear. Opening, rendering,
 * scrolling and live arrivals never do it in the default mode.
 */
export function useChannelRead({
  activeChannelId,
  isMember,
  timelineMessages,
  currentPubkey,
  historyExhausted,
  scope,
  clearReplies,
  onActed,
}: {
  activeChannelId: string | null;
  isMember: boolean | undefined;
  timelineMessages: TimelineMessage[];
  currentPubkey: string | undefined;
  historyExhausted: boolean;
  /** Community whose read state this view writes. */
  scope: string | null;
  /** Acknowledge the thread replies loaded right now. */
  clearReplies: () => void;
  /** A deliberate act happened; drop any frozen divider. */
  onActed: () => void;
}) {
  const {
    getChannelReadAt,
    markChannelRead,
    readChannel,
    readMode,
    readStateVersion,
    threadReplySeenReady,
  } = useAppShell();
  const { canRead } = useConversationReadAdmission();
  const channelId = isMember === false ? null : activeChannelId;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a marker can advance without replacing the getter.
  const position = React.useMemo(
    () => (channelId ? getChannelReadAt(channelId) : null),
    [channelId, getChannelReadAt, readStateVersion],
  );
  const reachesPosition =
    historyExhausted ||
    (position !== null &&
      timelineMessages.some(
        ({ parentId, createdAt }) => !parentId && createdAt <= position,
      ));

  const latestTopLevelAt = React.useCallback(
    () =>
      timelineMessages.reduce(
        (latest, message) =>
          !isChannelRow(message) || message.pending
            ? latest
            : Math.max(latest, message.createdAt),
        0,
      ),
    [timelineMessages],
  );

  const markRead = React.useCallback(() => {
    if (!channelId) return;
    const at = latestTopLevelAt();
    clearReplies();
    readChannel(channelId, at ? new Date(at * 1_000).toISOString() : null);
    onActed();
  }, [channelId, clearReplies, latestTopLevelAt, onActed, readChannel]);

  React.useEffect(() => {
    if (!channelId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !isMarkReadShortcut(event) ||
        (event.target instanceof Element && event.target.closest(OWNS_KEYS)) ||
        document.querySelector('[role="dialog"], [role="alertdialog"]') ||
        !canRead()
      )
        return;
      event.preventDefault();
      markRead();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canRead, channelId, markRead]);

  // Sending is asynchronous. A community or identity switch, or leaving the
  // view, must not let a late acknowledgement reach another read state.
  const owner = `${scope}:${currentPubkey}`;
  const liveOwner = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    liveOwner.current = owner;
    return () => {
      liveOwner.current = null;
    };
  }, [owner]);

  /** Snapshot now; acknowledge only what was loaded when the reader sent. */
  const captureReply = React.useCallback(() => {
    const at = latestTopLevelAt();
    return () => {
      if (!channelId || !at || liveOwner.current !== owner) return;
      markChannelRead(channelId, new Date(at * 1_000).toISOString(), {
        topLevelOnly: true,
      });
      onActed();
    };
  }, [channelId, latestTopLevelAt, markChannelRead, onActed, owner]);

  const seen = React.useRef({ channelId, ids: new Set<string>() });
  if (seen.current.channelId !== channelId)
    seen.current = { channelId, ids: new Set() };
  const candidates = React.useMemo(
    () =>
      timelineMessages.filter(
        (message) =>
          isChannelRow(message) &&
          !message.pending &&
          message.pubkey?.toLowerCase() !== currentPubkey?.toLowerCase() &&
          isConversationalUnreadKind(message.kind),
      ),
    [currentPubkey, timelineMessages],
  );
  const settle = React.useCallback(() => {
    if (!channelId || readMode !== "after-seen" || !threadReplySeenReady)
      return;
    const next = advanceSeenFrontier(
      candidates,
      position,
      seen.current.ids,
      reachesPosition,
    );
    if (next !== null)
      markChannelRead(channelId, new Date(next * 1_000).toISOString(), {
        preserveForcedUnread: true,
        topLevelOnly: true,
      });
  }, [
    candidates,
    channelId,
    markChannelRead,
    position,
    reachesPosition,
    readMode,
    threadReplySeenReady,
  ]);
  // Older pages can complete a run that was already displayed.
  React.useEffect(settle, [settle]);
  // Stable, so an unrelated render never restarts a row's running clock.
  const latestSettle = React.useRef({ canRead, settle });
  React.useLayoutEffect(() => {
    latestSettle.current = { canRead, settle };
  }, [canRead, settle]);
  const onSeen = React.useCallback((messages: TimelineMessage[]) => {
    if (!latestSettle.current.canRead()) return;
    for (const { id } of messages) seen.current.ids.add(id);
    latestSettle.current.settle();
  }, []);

  const channelRead = React.useMemo<ChannelRead | undefined>(
    () =>
      channelId
        ? {
            ready: threadReplySeenReady,
            reachesPosition,
            hasPosition: position !== null,
            markRead,
            onSeen: readMode === "after-seen" ? onSeen : undefined,
          }
        : undefined,
    [
      channelId,
      markRead,
      onSeen,
      position,
      reachesPosition,
      readMode,
      threadReplySeenReady,
    ],
  );
  return { channelRead, captureReply };
}
