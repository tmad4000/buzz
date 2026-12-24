import {
  captureReadingPosition,
  restoreReadingPosition,
  type TimelineReadingPosition,
} from "./timelineReadingPosition";
import type { ThreadSummaryRenderer } from "./TimelineMessageRow";
import * as React from "react";
import { createPortal } from "react-dom";

import {
  isDeferredTimelineSnapshotStale,
  isRenderedTimelineBehindHistoryPrepend,
  selectTimelineBodySurface,
  selectTimelineIntroSurface,
} from "@/features/messages/lib/timelineSnapshot";
import { handleTimelineMentionCopy } from "@/features/messages/lib/timelineMentionCopy";
import { preloadTimelineImages } from "@/features/messages/lib/timelineImagePreload";
import type { TimelineMessage } from "@/features/messages/types";
import type { MainTimelineEntry } from "@/features/messages/lib/threadPanel";
import type { ChannelWindowThreadSummary } from "@/features/messages/lib/channelWindowStore";
import type { UserProfileLookup } from "@/features/profile/lib/identity";
import type { ChannelType } from "@/shared/api/types";
import { cn } from "@/shared/lib/cn";
import { channelChrome } from "@/shared/layout/chromeLayout";
import { Spinner } from "@/shared/ui/spinner";
import { TooltipProvider } from "@/shared/ui/tooltip";
import { useCommittedEmptyTimeline } from "./useCommittedEmptyTimeline";
import { UnreadPill, unreadCountLabel } from "@/shared/ui/UnreadPill";
import { ChannelIntroBlock, type ChannelIntro } from "./ChannelIntroBlock";
import { MessageTimelineErrorCard } from "./MessageTimelineErrorCard";
import { TimelineSkeleton, useTimelineSkeletonRows } from "./TimelineSkeleton";
import { TimelineMessageList } from "./TimelineMessageList";
import {
  TimelinePaintSnapshotCapture,
  TimelinePaintSnapshotOverlay,
  useTimelinePaintSnapshot,
} from "./TimelinePaintSnapshotOverlay";
import type { TimelineVirtualizerApi } from "./TimelineMessageList";
import { MarkChannelReadFooter } from "./MarkChannelReadFooter";
import { useFirstUnreadIsAbove, useUnreadLanding } from "./useUnreadLanding";
import {
  useStaleEntryRevalidation,
  withSeenHeld,
} from "./useStaleEntryRevalidation";
import { isChannelRow } from "@/features/channels/ui/useChannelRead";
import {
  TimelineViewContext,
  useTimelineView,
} from "@/features/channels/ui/TimelineViewContext";
import { useAnchoredScroll } from "./useAnchoredScroll";
import { useLoadOlderOnScroll } from "./useLoadOlderOnScroll";
import { useBufferedTimelineMessages } from "./useBufferedTimelineMessages";
import { useSemanticTimelineBottom } from "./useSemanticTimelineBottom";
import {
  DirectMessageIntroAvatarStack,
  type DirectMessageIntroParticipant,
} from "./DirectMessageIntroAvatarStack";
import { useSettleGatedPrependMessages } from "./useSettleGatedPrependMessages";

const RESTORE_TO_MESSAGE_SETTLE_MS = 1_200;

export type MessageTimelineHandle = {
  captureReadingPosition: () => TimelineReadingPosition | null;
  getReadingContainer: () => HTMLElement | null;
  prepareSentJump: (id: string | null) => void;
  jumpToSentMessage: (id: string) => boolean;
  restoreReadingPosition: (
    snapshot: TimelineReadingPosition,
  ) => (() => void) | undefined;
  /**
   * Launch restore: land `messageId` with its top `offsetPx` below the
   * viewport top. The virtualizer owns convergence (it re-asserts the index
   * until rows are measured), so manual pixel loops cannot fight it.
   */
  restoreToMessage: (messageId: string, offsetPx: number) => boolean;
  /** True once the timeline's own first landing has run; a restore waits. */
  hasCompletedInitialLanding: () => boolean;
  scrollToBottomOnNextUpdate: () => void;
  settleAtBottom: () => boolean;
};

type MessageTimelineProps = {
  channelId?: string | null;
  channelIntro?: ChannelIntro | null;
  channelName?: string;
  channelType?: ChannelType | null;
  huddleMemberPubkeys?: readonly string[];
  huddleMemberPubkeysPending?: boolean;
  messages: TimelineMessage[];
  mainEntries?: MainTimelineEntry[];
  /** Relay thread summaries (root id → summary) for the deferred-pass entry
   *  fallback, so badge rows survive while a scrollback page commits. */
  threadSummaries?: ReadonlyMap<string, ChannelWindowThreadSummary>;
  directMessageIntro?: {
    displayName: string;
    participants: DirectMessageIntroParticipant[];
  } | null;
  isError?: boolean;
  isLoading?: boolean;
  onRetry?: () => void;
  entranceMessageId?: string | null;
  onEntranceMessageComplete?: (messageId: string) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  currentPubkey?: string;
  fetchOlder?: () => Promise<void>;
  hasOlderMessages?: boolean;
  /**
   * True when the loaded window provably starts at the channel's beginning
   * (a resolved tail page with `hasMore: false`) — NOT merely the absence of
   * a paging signal. Gates the oldest loaded day's divider.
   */
  historyExhausted?: boolean;
  /** Optional external ref to the scroll container — used by the parent to
   *  observe scroll position or adjust padding dynamically. */
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  /** True when the timeline has the composer overlay below it. */
  hasComposerOverlay?: boolean;
  /** Composer dock target, or null while its slot is absent. */
  latestControlHost?: HTMLElement | null;
  /** Companion huddle transcripts are live conversations, not channel history. */
  hideDayDividers?: boolean;
  /** Show speaker identity on every row instead of grouping consecutive messages. */
  alwaysShowMessageIdentity?: boolean;
  /** Hide agent access-policy badges in the purpose-built Huddle chat. */
  hideAgentAccessBadges?: boolean;
  /** Stable context rendered above the timeline, including when it is empty. */
  pinnedIntro?: React.ReactNode;
  isFetchingOlder?: boolean;
  messageFooters?: Record<string, React.ReactNode>;
  /** Map from lowercase pubkey → persona display name for bot members. */
  personaLookup?: Map<string, string>;
  profiles?: UserProfileLookup;
  ownerProfiles?: UserProfileLookup;
  followThreadById?: (rootId: string) => void;
  isFollowingThreadById?: (rootId: string) => boolean;
  isMessageUnreadById?: (messageId: string) => boolean;
  onDelete?: (message: TimelineMessage) => void;
  onEdit?: (message: TimelineMessage) => void;
  onMarkUnread?: (message: TimelineMessage) => void;
  onMarkRead?: (message: TimelineMessage) => void;
  onReply?: (message: TimelineMessage) => void;
  onOpenThread?: (message: TimelineMessage) => void;
  renderThreadSummary?: ThreadSummaryRenderer;
  isSendingVideoReviewComment?: boolean;
  onSendVideoReviewComment?: (
    message: TimelineMessage,
    content: string,
    mentionPubkeys: string[],
    mediaTags?: string[][],
    parentEventId?: string,
  ) => Promise<void>;
  unfollowThreadById?: (rootId: string) => void;
  onToggleReaction?: (
    message: TimelineMessage,
    emoji: string,
    remove: boolean,
  ) => Promise<void>;
  /** The message ID of the currently active find-in-channel match. */
  searchActiveMessageId?: string | null;
  /** Set of message IDs that match the current find-in-channel query. */
  searchMatchingMessageIds?: Set<string>;
  /** The current find-in-channel query string. */
  searchQuery?: string;
  targetMessageId?: string | null;
  onTargetReached?: (messageId: string) => void;
  splitThreadPanelOpen?: boolean;
  /** Event id of the oldest unread top-level message, or null. */
  firstUnreadMessageId?: string | null;
  /** Count of unread top-level messages. */
  unreadCount?: number;
  /** Per-thread unread counts keyed by thread root id. */
  threadUnreadCounts?: ReadonlyMap<string, number>;
};

/** Stable empty reference used as the `useDeferredValue` initial value so the
 *  first render on channel entry stays light instead of blocking on the full
 *  message list. Must be module-level so its identity never changes. */
const EMPTY_MESSAGES: TimelineMessage[] = [];

type TimelineSnapshot = {
  channelId: string | null;
  messages: TimelineMessage[];
  /**
   * History-exhaustion proof captured with the SAME rows it was derived from.
   * The oldest-day divider may only exist when this is true, and rows and
   * proof must travel every transport stage (deferral, buffering, settle
   * gating) as one value: delivering a fresh proof on the urgent render path
   * while the rows ride the deferred path lets an intermediate commit mint a
   * divider against the previous, partially-loaded oldest day — which breaks
   * Virtua's exact-suffix shift admission when the withheld same-day rows
   * finally land (the pass-1 tear, ledgered 2026-07-11).
   */
  historyExhausted: boolean;
};

const EMPTY_TIMELINE_SNAPSHOT: TimelineSnapshot = {
  channelId: null,
  messages: EMPTY_MESSAGES,
  historyExhausted: false,
};

const MessageTimelineBase = React.forwardRef<
  MessageTimelineHandle,
  MessageTimelineProps
>(function MessageTimeline(
  {
    channelId,
    channelIntro = null,
    directMessageIntro = null,
    messages,
    mainEntries,
    threadSummaries,
    isError = false,
    isLoading = false,
    onRetry,
    entranceMessageId = null,
    onEntranceMessageComplete,
    emptyTitle = "No messages yet",
    emptyDescription = "Send the first message to start the thread.",
    currentPubkey,
    fetchOlder,
    hasComposerOverlay = true,
    latestControlHost,
    hideDayDividers = false,
    alwaysShowMessageIdentity = false,
    hideAgentAccessBadges = false,
    pinnedIntro,
    hasOlderMessages = true,
    historyExhausted = false,
    isFetchingOlder = false,
    followThreadById,
    huddleMemberPubkeys,
    huddleMemberPubkeysPending = false,
    isFollowingThreadById,
    isMessageUnreadById,
    messageFooters,
    personaLookup,
    profiles,
    ownerProfiles,
    onDelete,
    onEdit,
    onMarkUnread,
    onMarkRead,
    onReply,
    onOpenThread,
    renderThreadSummary,
    channelName,
    channelType,
    isSendingVideoReviewComment = false,
    onSendVideoReviewComment,
    onToggleReaction,
    unfollowThreadById,
    scrollContainerRef: externalScrollRef,
    searchActiveMessageId = null,
    searchMatchingMessageIds,
    searchQuery,
    targetMessageId = null,
    onTargetReached,
    splitThreadPanelOpen = false,
    firstUnreadMessageId = null,
    unreadCount = 0,
    threadUnreadCounts,
  }: MessageTimelineProps,
  ref,
) {
  const internalScrollRef = React.useRef<HTMLDivElement>(null);
  const scrollContainerRef = externalScrollRef ?? internalScrollRef;
  const contentRef = React.useRef<HTMLDivElement>(null);
  const topSentinelRef = React.useRef<HTMLDivElement>(null);
  const [virtualizerScrollParent, setVirtualizerScrollParent] =
    React.useState<HTMLDivElement | null>(null);
  const [virtualizerRenderVersion, bumpVirtualizerRenderVersion] =
    React.useReducer((version: number) => version + 1, 0);
  const [timelineVirtualizerApi, setTimelineVirtualizerApi] =
    React.useState<TimelineVirtualizerApi | null>(null);
  const useTimelineVirtualizer = true;
  const activeScrollContainerRef = React.useMemo(
    () => ({
      get current() {
        return virtualizerScrollParent ?? scrollContainerRef.current;
      },
    }),
    [scrollContainerRef, virtualizerScrollParent],
  );

  // Gate the heavy timeline render (each row runs a synchronous
  // react-markdown parse) behind React concurrency. `useDeferredValue` lets the
  // commit that rebuilds the message list yield to higher-priority work, so the
  // main thread stops freezing and the OS no longer shows the busy cursor when
  // entering a channel. We pass `initialValue: []` so even the FIRST render on
  // channel entry stays light — the heavy list streams in on a deferred commit
  // rather than blocking the initial paint. We deliberately drive BOTH the
  // scroll manager and the rendered list off the same deferred value —
  // scroll/autoscroll/deep-link logic reads the DOM (`scrollIntoView`,
  // ResizeObserver on the content), so it must stay consistent with what's
  // actually painted. You can't scroll to a row that hasn't committed yet.
  // Channel id travels with the deferred message snapshot. Without that guard, a
  // route change can paint the previous channel's deferred rows for a frame even
  // though the sidebar/header already moved to the new channel.
  const liveSnapshot = React.useMemo<TimelineSnapshot>(
    () => ({ channelId: channelId ?? null, messages, historyExhausted }),
    [channelId, historyExhausted, messages],
  );
  const deferredSnapshot = React.useDeferredValue(
    liveSnapshot,
    EMPTY_TIMELINE_SNAPSHOT,
  );
  const deferredMessages = deferredSnapshot.messages;
  const imagePreloadStateRef = React.useRef({
    activeImages: new Set<HTMLImageElement>(),
    requestedUrls: new Set<string>(),
  });
  React.useEffect(() => {
    preloadTimelineImages(messages, imagePreloadStateRef.current);
  }, [messages]);
  const isDeferredSnapshotStale = isDeferredTimelineSnapshotStale({
    deferredSnapshot,
    liveSnapshot,
  });
  const isRenderPending = deferredSnapshot !== liveSnapshot;
  const scrollRestorationId = targetMessageId
    ? `message-timeline:${channelId ?? "none"}:target:${targetMessageId}`
    : `message-timeline:${channelId ?? "none"}`;
  // Keep the scroll node's DOM lifetime scoped to a channel. TanStack Router's
  // scroll-restoration listener runs outside React and may write a saved
  // scrollTop into the current scroll element during navigation; reusing the
  // same node across channel routes can leave the newly-loaded message list
  // painted at a stale offset until the user's next scroll event forces layout.
  const scrollContainerDomKey = channelId ?? "none";

  React.useLayoutEffect(() => {
    // Re-read after `scrollContainerDomKey` swaps the keyed scroll DOM node.
    void scrollContainerDomKey;
    if (!useTimelineVirtualizer) {
      setVirtualizerScrollParent(scrollContainerRef.current);
    }
    setTimelineVirtualizerApi(null);
  }, [scrollContainerRef, scrollContainerDomKey]);

  const hasPersistentIntro =
    channelIntro !== null || directMessageIntro !== null || pinnedIntro != null;
  const timelineIsLoading = isLoading || isDeferredSnapshotStale;
  const preserveSettledEmptyIntro = useCommittedEmptyTimeline({
    channelId: channelId ?? null,
    deferredCount: deferredMessages.length,
    hasPersistentIntro,
    isLoading: timelineIsLoading,
    liveCount: messages.length,
  });
  const timelineBodySurface = selectTimelineBodySurface({
    deferredCount: deferredMessages.length,
    preserveSettledEmptyIntro,
    isError,
    isLoading: timelineIsLoading,
    liveCount: messages.length,
  });
  const showTimelineSkeleton = timelineBodySurface === "skeleton";
  const showTimelineError = timelineBodySurface === "error";
  const [isSemanticallyAtBottom, setIsSemanticallyAtBottom] =
    React.useState(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset semantic tail state when the active channel changes
  React.useEffect(() => {
    setIsSemanticallyAtBottom(true);
  }, [channelId]);
  // Zulip-style data semantics: once the reader leaves the bottom, keep the
  // virtualizer's logical tail frozen. Live arrivals accumulate behind the
  // "new messages" affordance instead of changing Virtua's item model under
  // the reading position. Prepends still flow through immediately and Virtua's
  // `shift` transaction preserves the stable keyed row.
  const [sentJumpId, setSentJumpId] = React.useState<string | null>(null);
  const bufferedTimeline = useBufferedTimelineMessages({
    channelId,
    isAtBottom:
      isSemanticallyAtBottom ||
      sentJumpId !== null ||
      targetMessageId !== null ||
      searchActiveMessageId !== null,
    messages: deferredMessages,
  });
  // Hold older-page render commits until the scroller is at rest: WKWebView
  // can drop scrollTop compensation writes during live trackpad momentum.
  // Full rationale in useSettleGatedPrependMessages.
  //
  // The history-exhaustion proof rides through this gate as snapshot metadata
  // (`meta`), so while a prepend is withheld the rendered rows keep the proof
  // they were projected with. The buffering stage above cannot split the pair:
  // it only freezes the TAIL (live arrivals) and passes history prepends
  // through unchanged, so the oldest rows the proof speaks about are exactly
  // the deferred snapshot's oldest rows.
  const {
    messages: renderedMessages,
    meta: renderedHistoryExhausted,
    isHoldingPrepend,
  } = useSettleGatedPrependMessages({
    channelId,
    messages: bufferedTimeline.messages,
    meta: deferredSnapshot.historyExhausted,
    scrollElementRef: activeScrollContainerRef,
  });

  const {
    highlightedMessageId,
    isAtBottom,
    newMessageCount,
    onScroll,
    scrollToBottom,
    scrollToBottomOnNextUpdate,
    settleAtBottomAfterLayout,
    hasCompletedInitialLanding,
    scrollToMessage,
    onVirtualizerAtBottomStateChange,
  } = useAnchoredScroll({
    channelId,
    contentRef,
    isLoading: showTimelineSkeleton,
    messages: renderedMessages,
    onTargetReached,
    scrollContainerRef: activeScrollContainerRef,
    splitPanelOpen: splitThreadPanelOpen,
    targetMessageId,
    virtualCancelBottomIntent: timelineVirtualizerApi?.cancelBottomIntent,
    virtualScrollToMessage: timelineVirtualizerApi?.scrollToMessage,
    virtualScrollToBottom: timelineVirtualizerApi?.scrollToBottom,
    virtualSettleAtBottom: timelineVirtualizerApi?.settleAtBottom,
    virtualPreserveReadingPosition:
      timelineVirtualizerApi?.preserveReadingPosition,
    virtualIsBottomPinned: timelineVirtualizerApi?.isBottomPinned,
    virtualizerOwnsPrependAnchoring: useTimelineVirtualizer,
    virtualizerRenderVersion,
  });

  const handleVirtualizerAtBottomStateChange = useSemanticTimelineBottom({
    channelId,
    isSemanticallyAtBottom,
    setIsSemanticallyAtBottom,
    onVirtualizerAtBottomStateChange,
  });

  const timelineIntroSurface = showTimelineError
    ? null
    : selectTimelineIntroSurface({
        hasChannelIntro: channelIntro !== null && directMessageIntro === null,
        hasDirectMessageIntro: directMessageIntro !== null,
        hasReachedChannelStart:
          !isRenderedTimelineBehindHistoryPrepend(deferredMessages, messages) &&
          !isHoldingPrepend &&
          (messages.length === 0 || (!hasOlderMessages && !isFetchingOlder)),
        isSkeletonVisible: showTimelineSkeleton,
      });
  const showDirectMessageIntro =
    timelineIntroSurface === "direct-message-intro";
  const showChannelIntro = timelineIntroSurface === "channel-intro";
  const activeDirectMessageIntro = showDirectMessageIntro
    ? directMessageIntro
    : null;
  const activeChannelIntro = showChannelIntro ? channelIntro : null;
  const activePinnedIntro = pinnedIntro ?? null;
  const showIntro =
    activeDirectMessageIntro !== null ||
    activeChannelIntro !== null ||
    activePinnedIntro !== null;
  const showGenericEmpty = timelineBodySurface === "empty" && !showIntro;
  const showMessageList = timelineBodySurface === "list";
  const showChannelIntroOnly = activeChannelIntro !== null && !showMessageList;
  const showPinnedIntroOnly = activePinnedIntro !== null && !showMessageList;
  const omitHistoryLeadIn = showChannelIntroOnly || showPinnedIntroOnly;

  const prepareForOwnMessage = React.useCallback(() => {
    // The user's own send is the deliberate Zulip exception: release buffered
    // output before arming the next-append bottom pin so the sent row can enter
    // Virtua's model and become the new physical floor.
    setIsSemanticallyAtBottom(true);
    scrollToBottomOnNextUpdate();
  }, [scrollToBottomOnNextUpdate]);

  React.useImperativeHandle(
    ref,
    () => ({
      getReadingContainer: () => activeScrollContainerRef.current,
      prepareSentJump: setSentJumpId,
      jumpToSentMessage: (id) => scrollToMessage(id, { highlight: true }),
      captureReadingPosition: () =>
        activeScrollContainerRef.current
          ? captureReadingPosition(
              activeScrollContainerRef.current,
              messages.map((m) => m.id),
            )
          : null,
      restoreReadingPosition: (snapshot) => {
        const container = activeScrollContainerRef.current;
        if (!container) return;
        const ids = messages.map((message) => message.id);
        const inlineRoot = snapshot.inlineRootId;
        if (
          inlineRoot &&
          ids.includes(inlineRoot) &&
          snapshot.id &&
          !ids.includes(snapshot.id)
        )
          ids.push(snapshot.id);
        // A focus or measurement update can otherwise reanchor the editor
        // while the exact pre-send row and offset are being restored.
        const finishRestoration =
          timelineVirtualizerApi?.beginReadingRestoration();
        return restoreReadingPosition(
          container,
          snapshot,
          ids,
          (id) =>
            timelineVirtualizerApi?.scrollToMessage(
              id === snapshot.id && inlineRoot ? inlineRoot : id,
            ) ?? false,
          finishRestoration,
        );
      },
      restoreToMessage: (messageId, offsetPx) => {
        if (!timelineVirtualizerApi) {
          const container = activeScrollContainerRef.current;
          if (!container) return false;
          restoreReadingPosition(
            container,
            {
              id: messageId,
              offset: offsetPx,
              pixel: container.scrollTop,
              neighbors: [],
            },
            messages.map((message) => message.id),
            () => false,
          );
          return true;
        }
        const finish = timelineVirtualizerApi.beginReadingRestoration();
        const landed = timelineVirtualizerApi.scrollToMessage(messageId, {
          align: "start",
          offset: -offsetPx,
        });
        // Keep bottom-follow and focus re-anchoring off while it converges.
        window.setTimeout(finish, RESTORE_TO_MESSAGE_SETTLE_MS);
        return landed;
      },
      hasCompletedInitialLanding,
      scrollToBottomOnNextUpdate: prepareForOwnMessage,
      settleAtBottom: settleAtBottomAfterLayout,
    }),
    [
      prepareForOwnMessage,
      settleAtBottomAfterLayout,
      hasCompletedInitialLanding,
      scrollToMessage,
      timelineVirtualizerApi,
      activeScrollContainerRef,
      messages,
    ],
  );

  // Jump-to-message is purely DOM-based now: all loaded rows are mounted, so
  // `scrollToMessage` always finds the target row. No virtualizer convergence.
  const jumpToMessage = React.useCallback(
    (messageId: string, options?: { behavior?: ScrollBehavior }) => {
      return scrollToMessage(messageId, { highlight: true, ...options });
    },
    [scrollToMessage],
  );

  const timelineView = useTimelineView();
  const { channelRead, mode: timelineMode } = timelineView;
  const paintSnapshot = useTimelinePaintSnapshot(
    channelId ?? null,
    targetMessageId === null &&
      searchActiveMessageId === null &&
      // Unread landing (useUnreadLanding) moves a reader with a position to
      // the first unread; only that entry leaves the copied bottom view.
      !(firstUnreadMessageId !== null && channelRead?.hasPosition === true),
  );
  // Unread survives scrolling, so the jump stays available for as long as the
  // first unread message is above the viewport.
  const isFirstUnreadAbove = useFirstUnreadIsAbove(
    renderedMessages,
    firstUnreadMessageId,
    virtualizerScrollParent,
    virtualizerRenderVersion,
  );
  // A stale entry paints cached rows at once; landing on the first unread
  // waits until the relay window has revalidated them.
  const awaitingRevalidation = useStaleEntryRevalidation(
    paintSnapshot.queryClient,
    channelId ?? null,
  );
  // After-seen reading waits for the relay window itself, even through a
  // failed fetch: a dwell on unconfirmed rows must not move the read
  // frontier across a gap the relay window has yet to fill.
  const awaitingConfirmation = useStaleEntryRevalidation(
    paintSnapshot.queryClient,
    channelId ?? null,
    { untilConfirmed: true },
  );
  const seenHeldTimelineView = React.useMemo(
    () => withSeenHeld(timelineView, awaitingConfirmation),
    [awaitingConfirmation, timelineView],
  );
  useUnreadLanding({
    channelId,
    channelRead,
    disabled: targetMessageId !== null || searchActiveMessageId !== null,
    fetchOlder,
    firstUnreadMessageId,
    hasOlderMessages,
    isFetchingOlder: isFetchingOlder || isHoldingPrepend,
    isReady:
      !showTimelineSkeleton &&
      !isRenderPending &&
      !awaitingRevalidation &&
      timelineVirtualizerApi !== null,
    jumpToMessage: scrollToMessage,
    scroller: virtualizerScrollParent,
  });
  const showUnreadPill =
    isFirstUnreadAbove && unreadCount > 0 && !showTimelineSkeleton;
  // Loaded replies are not rows here unless the timeline is flat.
  const newestMessageId = React.useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (timelineMode === "timeline" || isChannelRow(message))
        return message.id;
    }
    return null;
  }, [messages, timelineMode]);
  const markRead = unreadCount > 0 ? channelRead?.markRead : undefined;
  const footers = React.useMemo(
    () =>
      markRead && newestMessageId
        ? {
            ...messageFooters,
            [newestMessageId]: (
              <>
                {messageFooters?.[newestMessageId]}
                <MarkChannelReadFooter onMarkRead={markRead} />
              </>
            ),
          }
        : messageFooters,
    [markRead, messageFooters, newestMessageId],
  );
  const handleJumpToOldestUnread = React.useCallback(() => {
    if (firstUnreadMessageId) {
      jumpToMessage(firstUnreadMessageId);
    }
  }, [firstUnreadMessageId, jumpToMessage]);

  // Scroll to the active search match when it changes. `jumpToMessage` updates
  // the scroll anchor (so the post-commit restore won't yank the view back off
  // the match) and, when virtualized, converges on the target through the index
  // model — the row may be windowed out of the DOM.
  const prevSearchActiveRef = React.useRef<string | null>(null);
  const pendingSearchTargetRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (showTimelineSkeleton) return;
    if (!searchActiveMessageId) {
      pendingSearchTargetRef.current = null;
    }
    if (
      !searchActiveMessageId ||
      searchActiveMessageId === prevSearchActiveRef.current
    ) {
      prevSearchActiveRef.current = searchActiveMessageId;
      return;
    }
    pendingSearchTargetRef.current = null;
    prevSearchActiveRef.current = searchActiveMessageId;
    if (!jumpToMessage(searchActiveMessageId, { behavior: "smooth" })) {
      pendingSearchTargetRef.current = searchActiveMessageId;
    }
  }, [jumpToMessage, searchActiveMessageId, showTimelineSkeleton]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: deferredMessages and virtualizerRenderVersion are intentional retry triggers — a search hit may be spliced into messages asynchronously, and in virtualized mode a phase-1 index jump only realizes the row; retry when the rendered range changes so the DOM-visible path can center and highlight it.
  React.useEffect(() => {
    const target = pendingSearchTargetRef.current;
    if (!target || showTimelineSkeleton) return;
    if (
      useTimelineVirtualizer &&
      !activeScrollContainerRef.current?.querySelector(
        `[data-message-id="${CSS.escape(target)}"]`,
      )
    ) {
      // Phase 1: ask the virtualizer to realize the match's index. The retry effect
      // runs again on range change and the DOM-visible path does the actual
      // center + highlight once the row exists.
      void jumpToMessage(target, { behavior: "auto" });
      return;
    }
    if (jumpToMessage(target, { behavior: "auto" })) {
      pendingSearchTargetRef.current = null;
    }
  }, [
    deferredMessages,
    jumpToMessage,
    showTimelineSkeleton,
    virtualizerRenderVersion,
  ]);

  const loadOlderViaVirtualizer = React.useCallback((): boolean => {
    // Indexed find navigation can legitimately land near the current history
    // boundary. Do not mistake that programmatic jump for scrollback intent and
    // prepend underneath the active match.
    // A settle-gate hold means the reader is still parked at the OLD
    // boundary — don't stack more page fetches behind the held commit.
    if (
      searchActiveMessageId ||
      !fetchOlder ||
      isFetchingOlder ||
      isHoldingPrepend ||
      showTimelineSkeleton ||
      !hasOlderMessages
    ) {
      return false;
    }
    void fetchOlder();
    return true;
  }, [
    fetchOlder,
    hasOlderMessages,
    isFetchingOlder,
    isHoldingPrepend,
    searchActiveMessageId,
    showTimelineSkeleton,
  ]);

  useLoadOlderOnScroll({
    fetchOlder: useTimelineVirtualizer ? undefined : fetchOlder,
    hasOlderMessages,
    isLoading: showTimelineSkeleton,
    scrollContainerRef: activeScrollContainerRef,
    sentinelRef: topSentinelRef,
  });

  const timelineSkeletonRows = useTimelineSkeletonRows({
    channelId,
    isLoading: showTimelineSkeleton,
    messages: showTimelineSkeleton ? EMPTY_MESSAGES : deferredMessages,
  });

  const virtualizedLeadingContent = React.useMemo(
    () =>
      activePinnedIntro ? (
        <div className="pt-3">{activePinnedIntro}</div>
      ) : activeChannelIntro ? (
        <ChannelIntroBlock className="pb-4 pt-2" intro={activeChannelIntro} />
      ) : activeDirectMessageIntro ? (
        <div
          className="mb-2 flex w-full flex-col items-start px-3 pb-2 pt-2 text-left"
          data-testid="message-dm-intro"
        >
          <DirectMessageIntroAvatarStack
            participants={activeDirectMessageIntro.participants}
          />
          <p className="mt-4 max-w-full truncate text-xl font-semibold leading-7 tracking-tight text-foreground">
            {activeDirectMessageIntro.displayName}
          </p>
          <p className="mt-1 max-w-full truncate whitespace-nowrap text-sm leading-5 text-muted-foreground">
            This is the beginning of your direct message with{" "}
            <span className="font-medium text-foreground">
              {activeDirectMessageIntro.displayName}
            </span>
            .
          </p>
        </div>
      ) : null,
    [activeChannelIntro, activeDirectMessageIntro, activePinnedIntro],
  );

  // The capture precedes the list and shares its channel key, so it is torn
  // down with the list and its cleanup runs (copying the list) before React
  // detaches the list's DOM in the same commit.
  const withPaintSnapshotCapture = (list: React.ReactNode) =>
    list ? (
      <>
        <TimelinePaintSnapshotCapture
          key={`paint-capture:${scrollContainerDomKey}`}
          channelId={channelId ?? null}
          containerRef={scrollContainerRef}
          queryClient={paintSnapshot.queryClient}
        />
        <TimelineViewContext.Provider value={seenHeldTimelineView}>
          {list}
        </TimelineViewContext.Provider>
      </>
    ) : null;

  const handleVirtualizerRangeChanged = React.useCallback(() => {
    bumpVirtualizerRenderVersion();
  }, []);

  const timelineList = showMessageList ? (
    <TimelineMessageList
      key={scrollContainerDomKey}
      channelId={channelId}
      channelName={channelName}
      channelType={channelType}
      currentPubkey={currentPubkey}
      firstUnreadMessageId={firstUnreadMessageId}
      followThreadById={followThreadById}
      highlightedMessageId={highlightedMessageId}
      huddleMemberPubkeys={huddleMemberPubkeys}
      huddleMemberPubkeysPending={huddleMemberPubkeysPending}
      isFollowingThreadById={isFollowingThreadById}
      isMessageUnreadById={isMessageUnreadById}
      entranceMessageId={entranceMessageId}
      onEntranceMessageComplete={onEntranceMessageComplete}
      messageFooters={footers}
      mainEntries={renderedMessages === messages ? mainEntries : undefined}
      holdActivityOrder={!isSemanticallyAtBottom}
      leadingContent={virtualizedLeadingContent}
      historyExhausted={renderedHistoryExhausted}
      hideDayDividers={hideDayDividers}
      alwaysShowMessageIdentity={alwaysShowMessageIdentity}
      hideAgentAccessBadges={hideAgentAccessBadges}
      threadSummaries={threadSummaries}
      summaryMessages={deferredMessages}
      messages={renderedMessages}
      onDelete={onDelete}
      onEdit={onEdit}
      onMarkUnread={onMarkUnread}
      onMarkRead={onMarkRead}
      onReply={onReply}
      onOpenThread={onOpenThread}
      renderThreadSummary={renderThreadSummary}
      isSendingVideoReviewComment={isSendingVideoReviewComment}
      onSendVideoReviewComment={onSendVideoReviewComment}
      onStartReached={loadOlderViaVirtualizer}
      onToggleReaction={onToggleReaction}
      onVirtualizerApiChange={setTimelineVirtualizerApi}
      onVirtualizerRangeChanged={handleVirtualizerRangeChanged}
      onVirtualizerScrollerChange={setVirtualizerScrollParent}
      onAtBottomStateChange={handleVirtualizerAtBottomStateChange}
      personaLookup={personaLookup}
      profiles={profiles}
      ownerProfiles={ownerProfiles}
      searchActiveMessageId={searchActiveMessageId}
      searchMatchingMessageIds={searchMatchingMessageIds}
      searchQuery={searchQuery}
      useVirtualizer={useTimelineVirtualizer}
      threadUnreadCounts={threadUnreadCounts}
      unfollowThreadById={unfollowThreadById}
    />
  ) : null;
  const timelineListWithCapture = withPaintSnapshotCapture(timelineList);

  // A frozen tail can still have buffered live rows when physically at bottom.
  const latestControl =
    !isAtBottom || bufferedTimeline.pendingCount > 0 ? (
      <UnreadPill
        className="max-w-full"
        direction="down"
        label={
          bufferedTimeline.pendingCount > 0
            ? unreadCountLabel(bufferedTimeline.pendingCount)
            : newMessageCount > 0
              ? unreadCountLabel(newMessageCount)
              : "Jump to latest"
        }
        onClick={() => {
          setIsSemanticallyAtBottom(true);
          window.requestAnimationFrame(() => scrollToBottom("auto"));
        }}
        testId="message-scroll-to-latest"
      />
    ) : null;

  return (
    <TooltipProvider>
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
        onCopy={handleTimelineMentionCopy}
      >
        {showUnreadPill ? (
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4",
              channelChrome.stickyTimelineTop,
            )}
          >
            <UnreadPill
              direction="up"
              label={unreadCountLabel(
                unreadCount,
                channelRead?.hasPosition && !channelRead.reachesPosition,
              )}
              onClick={handleJumpToOldestUnread}
              testId="message-unread-pill"
            />
          </div>
        ) : null}
        {/* `isFetchingOlder` clears on fetch resolve, but rows paint a frame
            later (deferred snapshot / settle-gate hold) — keep the spinner up
            until the page actually renders. */}
        {isFetchingOlder ||
        isHoldingPrepend ||
        isRenderedTimelineBehindHistoryPrepend(deferredMessages, messages) ? (
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 z-30 flex justify-center px-4",
              channelChrome.stickyTimelineTop,
            )}
            data-testid="message-timeline-fetching-older"
          >
            <span className="flex items-center rounded-full bg-background/80 p-1.5 shadow-sm ring-1 ring-border/40 backdrop-blur-sm">
              <Spinner className="h-4 w-4 border-2 text-muted-foreground" />
            </span>
          </div>
        ) : null}
        <div
          className={cn(
            "absolute inset-0 overflow-hidden",
            (!useTimelineVirtualizer || !showMessageList) &&
              cn(
                "overflow-y-auto overflow-x-hidden overscroll-contain px-2 pt-1",
                hasComposerOverlay
                  ? "pb-[var(--composer-overlay-height,6rem)]"
                  : "pb-4",
              ),
          )}
          data-buzz-conversation-scroll={
            useTimelineVirtualizer && showMessageList ? undefined : "true"
          }
          data-scroll-restoration-id={scrollRestorationId}
          data-testid={
            useTimelineVirtualizer && showMessageList
              ? undefined
              : "message-timeline"
          }
          key={scrollContainerDomKey}
          onScroll={useTimelineVirtualizer ? undefined : onScroll}
          ref={scrollContainerRef}
          {...paintSnapshot.containerProps}
        >
          {useTimelineVirtualizer && timelineList ? (
            <div
              className="h-full min-h-0 w-full"
              data-render-pending={isRenderPending ? "true" : undefined}
            >
              {timelineListWithCapture}
            </div>
          ) : (
            <div
              className={cn(
                "flex w-full flex-col gap-2",
                showChannelIntroOnly
                  ? channelChrome.timelineScrollerPadding
                  : channelChrome.contentPadding,
                (showIntro ||
                  showTimelineError ||
                  showGenericEmpty ||
                  showMessageList) &&
                  "min-h-full",
              )}
              ref={contentRef}
            >
              {omitHistoryLeadIn ? null : (
                <div ref={topSentinelRef} aria-hidden className="h-px" />
              )}

              {/* Fixed-height history slot keeps the virtual spacer's offset
                  stable across load-older fetches. The intro-only state has no
                  history to anchor, so omitting it matches the virtualized
                  leading row's top geometry when the first message arrives. */}
              {omitHistoryLeadIn ? null : <div aria-hidden className="h-8" />}

              <div
                className={cn(
                  "flex min-h-[18rem] min-w-0 flex-col gap-2",
                  useTimelineVirtualizer && "min-h-0 flex-1",
                  (showIntro || showTimelineError || showGenericEmpty) &&
                    "min-h-full",
                  showMessageList &&
                    !showIntro &&
                    !useTimelineVirtualizer &&
                    "mt-auto",
                )}
              >
                {showTimelineSkeleton ? (
                  <TimelineSkeleton rows={timelineSkeletonRows} />
                ) : null}
                {showTimelineError ? (
                  <MessageTimelineErrorCard onRetry={onRetry} />
                ) : null}
                {activeDirectMessageIntro ? (
                  <div
                    className="mt-auto flex w-full flex-col items-start px-3 py-2 text-left"
                    data-testid="message-dm-intro"
                  >
                    <DirectMessageIntroAvatarStack
                      participants={activeDirectMessageIntro.participants}
                    />
                    <p className="mt-4 max-w-full truncate text-xl font-semibold leading-7 tracking-tight text-foreground">
                      {activeDirectMessageIntro.displayName}
                    </p>
                    <p className="mt-1 max-w-full truncate whitespace-nowrap text-sm leading-5 text-muted-foreground">
                      This is the beginning of your direct message with{" "}
                      <span className="font-medium text-foreground">
                        {activeDirectMessageIntro.displayName}
                      </span>
                      .
                    </p>
                  </div>
                ) : null}

                {activePinnedIntro ? (
                  <div className="pt-3">{activePinnedIntro}</div>
                ) : null}

                {activeChannelIntro ? (
                  /* Top-anchored like the virtualized leading row, so the
                     first message arrives below with zero layout shift. */
                  <ChannelIntroBlock
                    className="py-2"
                    intro={activeChannelIntro}
                  />
                ) : null}

                {showGenericEmpty ? (
                  <div
                    className="mt-auto rounded-2xl border border-dashed border-border/80 bg-card/70 px-6 py-10 text-center shadow-xs"
                    data-testid="message-empty"
                  >
                    <p className="text-base font-semibold tracking-tight">
                      {emptyTitle}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {emptyDescription}
                    </p>
                  </div>
                ) : null}

                {showMessageList ? (
                  <div
                    className={cn(
                      "flex flex-col gap-2",
                      !showIntro && !useTimelineVirtualizer && "mt-auto",
                      useTimelineVirtualizer && "min-h-0 flex-1",
                    )}
                    data-render-pending={isRenderPending ? "true" : undefined}
                  >
                    {timelineListWithCapture}
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>

        {paintSnapshot.snapshot ? (
          <TimelinePaintSnapshotOverlay
            containerRef={scrollContainerRef}
            onHandOver={paintSnapshot.handOver}
            snapshot={paintSnapshot.snapshot}
          />
        ) : null}

        {latestControl &&
          (latestControlHost ? (
            createPortal(latestControl, latestControlHost)
          ) : latestControlHost === undefined ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-50 flex justify-center px-4">
              {latestControl}
            </div>
          ) : null)}
      </div>
    </TooltipProvider>
  );
});

export const MessageTimeline = React.memo(MessageTimelineBase);
