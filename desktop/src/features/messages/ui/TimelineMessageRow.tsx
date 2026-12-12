import { useTimelineView } from "@/features/channels/ui/TimelineViewContext";
import { useAppShell } from "@/app/AppShellContext";
import { isChannelRow } from "@/features/channels/ui/useChannelRead";
import { useVisibleThreadReplies } from "./useVisibleThreadReplies";
import { TimelineReplyChip } from "@/features/channels/ui/TimelineReplyChip";
import * as React from "react";

import type {
  MainTimelineEntry,
  TimelineThreadSummary,
} from "@/features/messages/lib/threadPanel";
import { THREAD_REPLY_ROW_MARGIN_INLINE_REM } from "@/features/messages/lib/threadTreeLayout";
import type { buildVideoReviewContextForMessage } from "@/features/messages/lib/videoReviewContext";
import { canManageMessageForCurrentUser } from "@/features/messages/lib/canManageMessage";
import type { TimelineMessage } from "@/features/messages/types";
import type { UserProfileLookup } from "@/features/profile/lib/identity";
import { cn } from "@/shared/lib/cn";
import { MessageRow } from "./MessageRow";
import { MessageThreadSummaryRow } from "./MessageThreadSummaryRow";
import { SystemMessageRow } from "./SystemMessageRow";
import { SplitPartRows } from "./SplitPartRows";

export type ThreadSummaryRenderer = (
  message: TimelineMessage,
  summary: TimelineThreadSummary,
) => React.ReactNode;

type ToggleReaction = (
  message: TimelineMessage,
  emoji: string,
  remove: boolean,
) => Promise<void>;

type SystemRowProps = {
  currentPubkey?: string;
  entries?: MainTimelineEntry[];
  entry?: MainTimelineEntry;
  footer: React.ReactNode;
  onToggleReaction?: ToggleReaction;
  profiles?: UserProfileLookup;
  ownerProfiles?: UserProfileLookup;
};

export function SystemRow({
  currentPubkey,
  entries,
  entry,
  footer,
  onToggleReaction,
  profiles,
  ownerProfiles,
}: SystemRowProps) {
  const systemEntries = entries ?? (entry ? [entry] : []);
  const firstEntry = systemEntries[0];
  const groupedMessages = React.useMemo(
    () => entries?.map((systemEntry) => systemEntry.message),
    [entries],
  );
  if (!firstEntry) return null;

  return (
    <div className="flex flex-col gap-1 pb-2.5">
      <SystemMessageRow
        groupedMessages={groupedMessages}
        message={firstEntry.message}
        currentPubkey={currentPubkey}
        onToggleReaction={onToggleReaction}
        profiles={profiles}
        ownerProfiles={ownerProfiles}
      />
      {footer}
    </div>
  );
}

type MessageRowItemProps = {
  channelId?: string | null;
  currentPubkey?: string;
  entry: MainTimelineEntry;
  followThreadById?: (rootId: string) => void;
  footer: React.ReactNode;
  highlightedMessageId?: string | null;
  huddleMemberPubkeys?: readonly string[];
  huddleMemberPubkeysPending?: boolean;
  hideAgentAccessBadges?: boolean;
  isContinuation?: boolean;
  isFollowedByContinuation?: boolean;
  isFollowingThreadById?: (rootId: string) => boolean;
  isUnread?: boolean;
  playEntrance?: boolean;
  onEntranceComplete?: (messageId: string) => void;
  onDelete?: (message: TimelineMessage) => void;
  onEdit?: (message: TimelineMessage) => void;
  onMarkUnread?: (message: TimelineMessage) => void;
  onMarkRead?: (message: TimelineMessage) => void;
  onReply?: (message: TimelineMessage) => void;
  onOpenThread?: (message: TimelineMessage) => void;
  renderThreadSummary?: ThreadSummaryRenderer;
  onToggleReaction?: ToggleReaction;
  profiles?: UserProfileLookup;
  searchActiveMessageId?: string | null;
  searchMatchingMessageIds?: Set<string>;
  searchQuery?: string;
  threadUnreadCounts?: ReadonlyMap<string, number>;
  unfollowThreadById?: (rootId: string) => void;
  videoReviewContext: ReturnType<typeof buildVideoReviewContextForMessage>;
};

export function MessageRowItem({
  channelId,
  currentPubkey,
  entry,
  followThreadById,
  footer,
  highlightedMessageId,
  huddleMemberPubkeys,
  huddleMemberPubkeysPending,
  hideAgentAccessBadges,
  isContinuation = false,
  isFollowedByContinuation = false,
  isFollowingThreadById,
  isUnread,
  playEntrance = false,
  onEntranceComplete,
  onDelete,
  onEdit,
  onMarkUnread,
  onMarkRead,
  onReply,
  onOpenThread,
  renderThreadSummary,
  onToggleReaction,
  profiles,
  searchActiveMessageId,
  searchMatchingMessageIds,
  searchQuery,
  threadUnreadCounts,
  unfollowThreadById,
  videoReviewContext,
}: MessageRowItemProps) {
  const { message } = entry;
  const rowRef = React.useRef<HTMLDivElement>(null);
  const timelineView = useTimelineView();
  const startedByAgent =
    timelineView.initiator?.evidence.roots.get(message.id) === "agents";
  const loadedAgentReplyCount =
    timelineView.initiator?.filter === "mine"
      ? timelineView.initiator.evidence.loadedAgentReplies.get(message.id)
      : undefined;
  const { readMode } = useAppShell();
  const readRows = React.useMemo(() => [message], [message]);
  useVisibleThreadReplies(
    rowRef,
    readRows,
    timelineView.mode === "timeline" && message.parentId
      ? timelineView.onRepliesRevealed
      : undefined,
    message.rootId ?? message.parentId ?? "",
    `${channelId}:${currentPubkey}:${message.id}`,
    { mode: readMode },
  );
  useVisibleThreadReplies(
    rowRef,
    readRows,
    readMode === "after-seen" && isChannelRow(message)
      ? timelineView.channelRead?.onSeen
      : undefined,
    message.id,
    `channel:${channelId}:${currentPubkey}:${message.id}`,
    { mode: "after-seen" },
  );
  const summary =
    entry.summary ??
    (renderThreadSummary && !message.pending
      ? {
          threadHeadId: message.id,
          replyCount: 0,
          lastReplyAt: null,
          participants: [],
        }
      : null);
  const canManage = canManageMessageForCurrentUser(
    message,
    currentPubkey,
    profiles,
  );
  const canDelete = canManage && onDelete ? onDelete : undefined;
  const canEdit = canManage && onEdit ? onEdit : undefined;
  const effectiveThreadRootId = message.rootId ?? message.id;

  const isSearchMatch = searchMatchingMessageIds?.has(message.id) ?? false;
  const isSearchActive = message.id === searchActiveMessageId;

  // With an inline thread, the thread owns the root's parts (the channel window
  // carries top-level rows only); otherwise the row renders the group itself.
  const splitParts = renderThreadSummary ? null : (
    <SplitPartRows
      parts={entry.splitParts}
      channelId={channelId}
      currentPubkey={currentPubkey}
      hideAgentAccessBadge={hideAgentAccessBadges}
      onDelete={onDelete}
      onEdit={onEdit}
      onReply={onReply}
      onToggleReaction={onToggleReaction}
      profiles={profiles}
      showDepthGuides={false}
    />
  );

  if (summary && onOpenThread) {
    const isHighlighted = message.id === highlightedMessageId || isSearchActive;
    return (
      <div
        ref={rowRef}
        className={cn(
          "relative mx-1 mb-1 flex flex-col gap-0 rounded-2xl px-0 py-1 transition-colors hover:bg-muted/50 focus-within:bg-muted/50",
          !renderThreadSummary && "group/message",
          isHighlighted &&
            "-mx-4 px-4 before:absolute before:-inset-y-1.5 before:inset-x-0 before:animate-[route-target-highlight-fade_2s_ease-out_forwards] before:bg-primary/10 before:content-[''] motion-reduce:before:animate-none sm:-mx-6 sm:px-6",
        )}
      >
        <MessageRow
          key={message.renderKey ?? message.id}
          channelId={channelId}
          currentPubkey={currentPubkey}
          highlighted={false}
          hoverBackground={false}
          huddleMemberPubkeys={huddleMemberPubkeys}
          huddleMemberPubkeysPending={huddleMemberPubkeysPending}
          hideAgentAccessBadge={hideAgentAccessBadges}
          isFollowingThread={
            !message.pending && isFollowingThreadById
              ? isFollowingThreadById(effectiveThreadRootId)
              : undefined
          }
          isUnread={isUnread}
          isContinuation={isContinuation}
          startedByAgent={startedByAgent}
          loadedAgentReplyCount={loadedAgentReplyCount}
          playEntrance={playEntrance}
          onEntranceComplete={onEntranceComplete}
          message={message}
          onDelete={canDelete}
          onEdit={canEdit}
          onFollowThread={
            !message.pending && followThreadById
              ? () => followThreadById(effectiveThreadRootId)
              : undefined
          }
          onMarkRead={onMarkRead}
          onMarkUnread={onMarkUnread}
          onToggleReaction={onToggleReaction}
          onReply={onReply}
          onUnfollowThread={
            !message.pending && unfollowThreadById
              ? () => unfollowThreadById(effectiveThreadRootId)
              : undefined
          }
          profiles={profiles}
          searchQuery={isSearchMatch ? searchQuery : undefined}
          showDepthGuides={false}
          videoReviewContext={videoReviewContext}
        />
        {splitParts}
        {renderThreadSummary ? (
          renderThreadSummary(message, summary)
        ) : (
          <MessageThreadSummaryRow
            depth={message.depth}
            message={message}
            onOpenThread={onOpenThread}
            showDepthGuides={false}
            summary={
              entry.splitParts
                ? {
                    ...summary,
                    // Parts render above; the count is replies only.
                    replyCount: Math.max(
                      0,
                      summary.replyCount - entry.splitParts.length,
                    ),
                  }
                : summary
            }
            summaryIndentOffsetRem={-THREAD_REPLY_ROW_MARGIN_INLINE_REM}
            unreadCount={threadUnreadCounts?.get(message.id)}
          />
        )}
        {footer}
      </div>
    );
  }

  return (
    <div
      ref={rowRef}
      className={cn(
        "flex flex-col gap-1",
        isFollowedByContinuation ? "pb-0" : "pb-2.5",
      )}
    >
      <TimelineReplyChip message={message} />
      <MessageRow
        key={message.renderKey ?? message.id}
        channelId={channelId}
        currentPubkey={currentPubkey}
        highlighted={message.id === highlightedMessageId || isSearchActive}
        huddleMemberPubkeys={huddleMemberPubkeys}
        huddleMemberPubkeysPending={huddleMemberPubkeysPending}
        hideAgentAccessBadge={hideAgentAccessBadges}
        isContinuation={isContinuation}
        startedByAgent={startedByAgent}
        loadedAgentReplyCount={loadedAgentReplyCount}
        isFollowingThread={
          !message.pending && isFollowingThreadById
            ? isFollowingThreadById(effectiveThreadRootId)
            : undefined
        }
        isUnread={isUnread}
        playEntrance={playEntrance}
        onEntranceComplete={onEntranceComplete}
        message={message}
        onDelete={canDelete}
        onEdit={canEdit}
        onFollowThread={
          !message.pending && followThreadById
            ? () => followThreadById(effectiveThreadRootId)
            : undefined
        }
        onMarkRead={onMarkRead}
        onMarkUnread={onMarkUnread}
        onToggleReaction={onToggleReaction}
        onReply={onReply}
        onUnfollowThread={
          !message.pending && unfollowThreadById
            ? () => unfollowThreadById(effectiveThreadRootId)
            : undefined
        }
        profiles={profiles}
        searchQuery={isSearchMatch ? searchQuery : undefined}
        showDepthGuides={false}
        videoReviewContext={videoReviewContext}
      />
      {splitParts}
      {footer}
    </div>
  );
}
