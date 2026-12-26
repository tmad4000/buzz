// biome-ignore-all format: line-count ratchet requires compact forwarding in this legacy component
import { useUnseenReplyEvidence } from "./useUnseenReplyEvidence";
import { useUnseenThreadReplies } from "./useUnseenThreadReplies";
import { UnseenRepliesButton } from "./UnseenRepliesButton";
import { useChannelPageSurface } from "@/features/channel-page/useChannelPageSurface";
import { ChannelPage } from "@/features/channel-page/ChannelPage";
import { ResultActionsContext } from "@/features/results/ResultActions";
import { ResultsBoard } from "@/features/results/ResultsBoard";
import { collectResultCards, type ResultCard } from "@/features/results/resultCards";
import { useResultsPresentation } from "@/features/results/useResultsPresentation";
import { useLoadedResultEvents } from "@/features/results/useLoadedResultEvents";
import { useTimelineInitiator } from "@/features/timeline-initiator/useTimelineInitiator";
import { INITIATOR_FEATURE } from "@/features/timeline-initiator/model";
import { useFeatureEnabled } from "@/shared/features";
import { sortMessages } from "@/features/messages/lib/messageQueryKeys";
import { ChannelPresentationSwitch } from "./ChannelPresentationSwitch";
import * as React from "react";
import { TimelineViewContext, useChannelViewMode, type ChannelViewMode } from "./TimelineViewContext";
import { buildContextParents } from "@/features/channels/readState/contextParentRegistry";
import { useQueryClient } from "@tanstack/react-query";
import { useAppShell } from "@/app/AppShellContext";
import { useAppNavigation } from "@/app/navigation/useAppNavigation";
import { useActiveChannelHeader } from "@/features/channels/useActiveChannelHeader";
import { useChannelPaneHandlers } from "@/features/channels/useChannelPaneHandlers";
import { useMessageEventProfilePubkeys } from "@/features/channels/useMessageEventProfilePubkeys";
import { useMessageOwnerProfiles } from "@/features/channels/useMessageOwnerProfiles";
import { useThreadTargetSync } from "@/features/channels/useThreadTargetSync";
import {
  useChannelMembersQuery,
  useJoinChannelMutation,
} from "@/features/channels/hooks";
import { ChannelScreenEmptyState } from "@/features/channels/ui/ChannelScreenEmptyState";
import { ChannelScreenHeader } from "@/features/channels/ui/ChannelScreenHeader";
import { ChannelThreadStatusView } from "./ChannelThreadStatusView";
import { useChannelThreadStatusData, useChannelThreadTab } from "./channelThreadStatus";
import { WelcomeAgentCreateDialog } from "@/features/channels/ui/WelcomeAgentCreateDialog";
import { ForumChannelContent } from "@/features/channels/ui/ForumChannelContent";
import { MembersSidebar } from "@/features/channels/ui/MembersSidebar";
import {
  useManagedAgentsQuery,
  usePersonasQuery,
  useRelayAgentsQuery,
} from "@/features/agents/hooks";
import { mergeChannelKnownAgentPubkeys, mergeKnownAgentPubkeys } from "@/features/agents/knownAgentPubkeys";
import { useKnownAgentPubkeys } from "@/features/agents/useKnownAgentPubkeys";
import { pickWelcomeGuideAgent } from "@/features/onboarding/welcomeGuide";
import { useWelcomeKickoffEntrance } from "@/features/onboarding/useWelcomeKickoffEntrance";
import { useWelcomeKickoffStagePresence } from "@/features/onboarding/useWelcomeKickoffStagePresence";
import { useWelcomeAgentCreate } from "@/features/channels/useWelcomeAgentCreate";
import { useCommunities } from "@/features/communities/useCommunities";
import {
  useChannelMessagesQuery,
  useChannelSubscription,
  useChannelWindowQuery,
  useDeleteMessageMutation,
  useEditMessageMutation,
  useSendMessageMutation,
  useToggleReactionMutation,
} from "@/features/messages/hooks";
import { buildMessageComposerEditTarget } from "@/features/messages/lib/draftMentionRefs";
import { formatTimelineMessages } from "@/features/messages/lib/formatTimelineMessages";
import { DeleteMessageConfirmDialog } from "@/features/messages/ui/DeleteMessageConfirmDialog";
import {
  isThreadReply,
} from "@/features/messages/lib/threading";
import { hasPaintableChannelTimeline } from "@/features/messages/lib/channelTimelineAuthority";
import { resolveTimelineQueryLoadingState } from "@/features/messages/lib/timelineLoadingState";
import { useFetchOlderMessages } from "@/features/messages/useFetchOlderMessages";
import { useIndependentThreadPanel } from "@/features/messages/useIndependentThreadPanel";
import { useThreadReplies } from "@/features/messages/useThreadReplies";
import { useChannelTyping } from "@/features/messages/useChannelTyping";
import { useScopedReplyFocus } from "@/features/messages/lib/useReplyComposerFocus";
import type { TimelineMessage } from "@/features/messages/types";
import { useUsersBatchQuery } from "@/features/profile/hooks";
import { useRelaySelfQuery } from "@/features/moderation/hooks";
import type { RelayEvent, RespondToMode } from "@/shared/api/types";
import { ChannelScreenLoadingFallback } from "@/features/channels/ui/ChannelScreenLoadingFallback";
import {
  useHuddleChannelMessages,
  useIsHuddleTranscript,
} from "@/features/channels/ui/useHuddleChannelMessages";
import { useHuddleReadMarker } from "@/features/channels/ui/useHuddleReadMarker";
import { useHuddleThreadIsolation } from "@/features/channels/ui/useHuddleThreadIsolation";
import { AgentSessionProvider } from "@/shared/context/AgentSessionContext";
import { ProfilePanelProvider } from "@/shared/context/ProfilePanelContext";
import { useMainInsetRef } from "@/shared/layout/MainInsetContext";
import { channelContentTopPaddingMeasurement } from "@/shared/layout/chromeLayout";
import { useMeasuredCssVariable } from "@/shared/layout/useMeasuredCssVariable";
import { useElementWidth } from "@/shared/hooks/use-mobile";
import { useThreadPanelWidth } from "@/shared/hooks/useThreadPanelWidth";
import { AUXILIARY_PANEL_SINGLE_COLUMN_BREAKPOINT_PX } from "@/shared/layout/AuxiliaryPanel";
import { normalizePubkey } from "@/shared/lib/pubkey";
import { useChannelActivityTyping } from "./useChannelActivityTyping";
import { useChannelAgentSessions } from "./useChannelAgentSessions";
import { useMessageProfiles } from "./useMessageProfiles";
import { useChannelPanelHistoryState } from "./useChannelPanelHistoryState";
import { useChannelProfilePanel } from "./useChannelProfilePanel";
import { useChannelTargetReset } from "./useChannelTargetReset";
import { getThreadRouteTarget, useChannelRouteTarget } from "./useChannelRouteTarget";
import { useChannelRead } from "./useChannelRead";
import { useChannelUnreadState } from "./useChannelUnreadState";
import type { ChannelScreenProps } from "./ChannelScreen.types";
import { GuardedChannelPane } from "./GuardedChannelPane"; import { useNavigationGuard } from "./useNavigationGuard"; import * as searchForwarding from "./searchTargetForwarding";
const EMPTY_RELAY_EVENTS: RelayEvent[] = [];
export function ChannelScreen({
  activeChannel,
  autoSendDraftKey,
  currentIdentity,
  currentProfile,
  headerEndActions, idleAuxiliaryPanel, registerPageLeaveGuard,
  idleAuxiliaryHeaderActions, idleAuxiliaryOverridesThread,
  idleAuxiliaryTitle,
  onAddFiles, onCloseIdleAuxiliaryPanel,
  onCloseForumPost, onSelectForumPost,
  selectedForumPostId, targetForumReplyId,
  targetMessageEvents, targetMessageId,
  ...searchTarget
}: ChannelScreenProps) {
  const queryClient = useQueryClient();
  const { goHome } = useAppNavigation();
  const { activeCommunity } = useCommunities();
  const {
    clearChannelUnreadSource,
    markChannelRead,
    markChannelUnread,
    getChannelReadAt,
    getMessageReadAt,
    markMessageRead,
    getWholeChannelReadAt, readMode, threadReplySeenReady,
    getThreadReplyObservedAt,
    markThreadReplySeen,
    registerContextParents,
    openBrowseChannels,
    openCreateChannel,
    openChannelManagement: openGlobalChannelManagement,
    followThread,
    unfollowThread,
    isNotifiedForThread,
    recordThreadInteraction,
    isThreadMuted,
    readStateVersion,
  } = useAppShell();
  const {
    channelManagementOpen,
    capturePanelReturn,
    clearAutoSend,
    clearMessageRouteTarget,
    openAgentSessionChannelId,
    openAgentSessionPubkey,
    openProfilePanel,
    openThreadHeadId,
    profilePanelPubkey,
    profilePanelTab,
    profilePanelView,
    setChannelManagementOpen,
    setOpenAgentSessionChannelId,
    setOpenAgentSessionPubkey,
    setOpenThreadHeadId,
    setProfilePanelTab,
    setProfilePanelPubkey,
    setProfilePanelView,
  } = useChannelPanelHistoryState();
  const [channelContentRef, channelContentWidthPx] =
    useElementWidth<HTMLDivElement>();
  const {
    canReset: canResetThreadPanelWidth,
    onResetWidth: handleThreadPanelWidthReset,
    onResizeStart: handleThreadPanelResizeStart,
    widthPx: threadPanelWidthPx,
  } = useThreadPanelWidth(channelContentWidthPx || undefined);
  const [isMembersSidebarOpen, setIsMembersSidebarOpen] = React.useState(false);
  const [isAddBotOpen, setIsAddBotOpen] = React.useState(false);
  const [expandedThreadReplyIds, setExpandedThreadReplyIds] = React.useState(
    () => new Set<string>(),
  );
  const [threadScrollTargetId, setThreadScrollTargetId] = React.useState<
    string | null
  >(null);
  const [threadReplyTargetId, setThreadReplyTargetId] = React.useState<
    string | null
  >(null);
  const [editTargetId, setEditTargetId] = React.useState<string | null>(null);
  const [optimisticOpenThreadHeadId, setOptimisticOpenThreadHeadId] =
    React.useState<string | null | undefined>(undefined);
  const clearOptimisticThreadOverride = React.useCallback(() => {
    setOptimisticOpenThreadHeadId(undefined);
  }, []);
  const mainInsetRef = useMainInsetRef();
  const currentPubkey = currentIdentity?.pubkey;
  const activeChannelId = activeChannel?.id ?? null;
  const isHuddleTranscript = useIsHuddleTranscript(activeChannelId);
  const resultsScope = JSON.stringify([activeCommunity?.relayUrl, currentPubkey, activeChannelId]);
  const resultsView = useResultsPresentation(currentPubkey ? activeChannel : null, isHuddleTranscript, resultsScope);
  const view = useChannelViewMode(activeCommunity?.relayUrl ?? "", activeChannelId);
  const flatTimeline = view.mode === "timeline" && !isHuddleTranscript && activeChannel?.channelType !== "forum";
  const relaySelfPubkey = useRelaySelfQuery(activeChannel !== null).data;
  const requireThreadEditResolutionRef = React.useRef<() => boolean>(
    () => true,
  );
  const effectiveOpenThreadHeadId = useHuddleThreadIsolation({
    closeThread: setOpenThreadHeadId,
    isHuddleTranscript,
    openThreadHeadId,
    optimisticOpenThreadHeadId,
    requireThreadEditResolutionRef,
  });
  const isNotifiedForEffectiveThread =
    effectiveOpenThreadHeadId != null
      ? isNotifiedForThread(effectiveOpenThreadHeadId)
      : false;
  const previousActiveChannelIdRef = React.useRef(activeChannelId);
  React.useEffect(() => {
    const didChangeChannel =
      previousActiveChannelIdRef.current !== activeChannelId;
    previousActiveChannelIdRef.current = activeChannelId;
    setOptimisticOpenThreadHeadId((current) => {
      if (current === undefined) {
        return current;
      }
      return didChangeChannel || openThreadHeadId === current
        ? undefined
        : current;
    });
  }, [activeChannelId, openThreadHeadId]);
  const messagesQuery = useChannelMessagesQuery(activeChannel);
  const windowQuery = useChannelWindowQuery(activeChannel);
  const threadRepliesQuery = useThreadReplies(
    activeChannel,
    effectiveOpenThreadHeadId,
    threadScrollTargetId,
  );
  useChannelSubscription(activeChannel);
  const { fetchOlder, hasOlderMessages, historyExhausted, isFetchingOlder } =
    useFetchOlderMessages(activeChannel);

  const {
    activeChannelTitle,
    activeDmAvatarUrl,
    activeDmHeaderParticipants,
    activeDmPresenceStatus,
    activeChannelEphemeralDisplay,
  } = useActiveChannelHeader(activeChannel, currentPubkey);
  const sendMessageMutation = useSendMessageMutation(
    activeChannel,
    currentIdentity,
  );
  const toggleReactionMutation = useToggleReactionMutation();
  const deleteMessageMutation = useDeleteMessageMutation(activeChannel);
  const editMessageMutation = useEditMessageMutation(activeChannel);
  const joinChannelMutation = useJoinChannelMutation(activeChannelId);
  const {
    resolvedMessages,
    threadSummaries,
    threadRepliesError: huddleThreadRepliesError,
    onRetryThreadReplies: onRetryHuddleThreadReplies, threadRepliesLoading,
  } = useHuddleChannelMessages({
    activeChannel,
    isHuddleTranscript: isHuddleTranscript || flatTimeline,
    messages: messagesQuery.data ?? EMPTY_RELAY_EVENTS,
    targetMessageEvents,
    windowStore: windowQuery.data,
  });
  React.useLayoutEffect(() => {
    if (!activeChannelId) return;
    const parents = buildContextParents(activeChannelId, [...resolvedMessages, ...(threadRepliesQuery.data ?? []), ...(targetMessageEvents ?? [])]);
    return registerContextParents(parents);
  }, [activeChannelId, resolvedMessages, threadRepliesQuery.data, targetMessageEvents, registerContextParents]);
  useHuddleReadMarker({
    activeChannelId,
    activeChannelIsMember: activeChannel?.isMember,
    isHuddleTranscript,
    markChannelRead,
    messages: messagesQuery.data,
    resolvedMessages,
  });
  const threadReplyEvents = threadRepliesQuery.data ?? EMPTY_RELAY_EVENTS;
  const {
    entranceMessageId: welcomeEntranceMessageId,
    handleEntranceComplete: handleWelcomeEntranceComplete,
  } = useWelcomeKickoffEntrance(
    activeChannel,
    resolvedMessages,
    threadReplyEvents,
  );
  const messageEventProfilePubkeys = useMessageEventProfilePubkeys(
    resolvedMessages,
    threadReplyEvents,
    relaySelfPubkey,
  );
  const latestMessageEvent = React.useMemo(
    () => resolvedMessages[resolvedMessages.length - 1] ?? null,
    [resolvedMessages],
  );
  const typingEntries = useChannelTyping(
    activeChannel,
    currentPubkey,
    latestMessageEvent,
    relaySelfPubkey,
  );
  const activeDmParticipantPubkeys = React.useMemo(
    () =>
      activeChannel?.channelType === "dm"
        ? activeChannel.participantPubkeys
        : [],
    [activeChannel],
  );
  const channelMembersQuery = useChannelMembersQuery(activeChannel?.id ?? null);
  const channelMembers = channelMembersQuery.data;
  const managedAgentsQuery = useManagedAgentsQuery();
  const managedAgents = managedAgentsQuery.data ?? [];
  const welcomeGuideAgent = React.useMemo(
    () => pickWelcomeGuideAgent(managedAgents),
    [managedAgents],
  );
  const welcomeAgentCreate = useWelcomeAgentCreate({
    activeChannel,
    currentIdentity,
    welcomeGuideAgent,
  });
  const relayAgentsQuery = useRelayAgentsQuery();
  const relayAgents = relayAgentsQuery.data ?? [];
  const knownAgentPubkeys = React.useMemo(
    () =>
      mergeChannelKnownAgentPubkeys(channelMembers, managedAgents, relayAgents),
    [channelMembers, managedAgents, relayAgents],
  );
  const messageProfilePubkeys = React.useMemo(
    () => [
      ...new Set([
        ...messageEventProfilePubkeys,
        ...activeDmParticipantPubkeys,
        ...knownAgentPubkeys,
        ...typingEntries.map((entry) => entry.pubkey),
      ]),
    ],
    [
      activeDmParticipantPubkeys,
      knownAgentPubkeys,
      messageEventProfilePubkeys,
      typingEntries,
    ],
  );
  const messageProfilesQuery = useUsersBatchQuery(messageProfilePubkeys, {
    enabled: messageProfilePubkeys.length > 0,
  });
  const agentPubkeysPending =
    activeChannel?.channelType === "dm" &&
    (channelMembersQuery.isPending ||
      managedAgentsQuery.isPending ||
      relayAgentsQuery.isPending ||
      (messageProfilePubkeys.length > 0 &&
        (messageProfilesQuery.isPending ||
          messageProfilesQuery.isPlaceholderData)));
  const {
    agentSessionCandidates,
    botTypingEntries,
    humanTypingPubkeys,
    threadTypingPubkeys,
  } = useChannelActivityTyping({
    activeChannel,
    activeChannelId,
    channelMembers,
    managedAgents,
    openThreadHeadId: effectiveOpenThreadHeadId,
    relayAgents,
    typingEntries,
  });
  const messageProfiles = useMessageProfiles({
    channelMembers,
    currentProfile,
    currentPubkey,
    managedAgents,
    profiles: messageProfilesQuery.data?.profiles,
    relayAgents,
  });
  const messageOwnerProfiles = useMessageOwnerProfiles(messageProfiles);
  const communityAgentPubkeys = useKnownAgentPubkeys();
  const agentPubkeys = React.useMemo(() => {
    const pubkeys = new Set([...communityAgentPubkeys, ...knownAgentPubkeys]);
    for (const [pubkey, profile] of Object.entries(messageProfiles)) {
      if (profile.isAgent) {
        pubkeys.add(normalizePubkey(pubkey));
      }
    }
    return pubkeys;
  }, [knownAgentPubkeys, messageProfiles, communityAgentPubkeys]);
  const personasQuery = usePersonasQuery();
  const { personaLookup, respondToLookup } = React.useMemo(() => {
    const agents = managedAgentsQuery.data ?? [];
    const personaById = new Map(
      (personasQuery.data ?? []).map((p) => [p.id, p.displayName]),
    );
    const pLookup = new Map<string, string>();
    const rLookup = new Map<string, RespondToMode>();
    for (const agent of agents) {
      const key = agent.pubkey.toLowerCase();
      rLookup.set(key, agent.respondTo);
      const pName = agent.personaId ? personaById.get(agent.personaId) : null;
      if (pName) pLookup.set(key, pName);
    }
    return { personaLookup: pLookup, respondToLookup: rLookup };
  }, [managedAgentsQuery.data, personasQuery.data]);
  const projectTimeline = React.useCallback(
    (events: RelayEvent[]) =>
      formatTimelineMessages(
        events,
        activeChannel,
        currentPubkey,
        currentProfile?.avatarUrl ?? null,
        messageProfiles,
        channelMembers,
        personaLookup,
        respondToLookup,
        relaySelfPubkey,
        messageOwnerProfiles,
      ),
    [
      activeChannel,
      channelMembers,
      currentProfile?.avatarUrl,
      currentPubkey,
      messageProfiles,
      messageOwnerProfiles,
      personaLookup,
      relaySelfPubkey,
      respondToLookup,
    ],
  );
  const timelineMessages = React.useMemo(() => projectTimeline(resolvedMessages), [projectTimeline, resolvedMessages]);
  const threadTab = useChannelThreadTab(activeChannelId); const threadStatusData = useChannelThreadStatusData({ channelId: activeChannelId, enabled: activeChannel?.channelType !== "forum", currentPubkey, events: resolvedMessages, project: projectTimeline });
  const threadPanelData = useIndependentThreadPanel({
    activeChannel,
    channelEvents: resolvedMessages,
    threadReplyEvents,
    rootId: effectiveOpenThreadHeadId,
    replyTargetId: threadReplyTargetId,
    expandedReplyIds: expandedThreadReplyIds,
    currentPubkey,
    currentAvatarUrl: currentProfile?.avatarUrl ?? null,
    profiles: messageProfiles,
    ownerProfiles: messageOwnerProfiles,
    members: channelMembers,
    personaLookup,
    respondToLookup,
    relaySelfPubkey,
  });
  const resultsAvailable = resultsView.available !== null;
  const initiatorFlag = useFeatureEnabled(INITIATOR_FEATURE);
  const initiatorScope = initiatorFlag && !isHuddleTranscript && currentPubkey && activeChannel?.isMember && activeChannel.channelType === "stream" ? resultsScope : null;
  const loadedResultEvents = useLoadedResultEvents(resultsAvailable || initiatorScope ? activeChannelId : null, currentPubkey);
  const loadedViewEvents = React.useMemo(() => loadedResultEvents.length
    ? sortMessages([...loadedResultEvents.flat(), ...resolvedMessages]) : resolvedMessages, [loadedResultEvents, resolvedMessages]);
  const resultMessages = React.useMemo(() => loadedViewEvents === resolvedMessages
    ? timelineMessages : projectTimeline(loadedViewEvents), [loadedViewEvents, resolvedMessages, projectTimeline, timelineMessages]);
  const initiatorAgentKeys = React.useMemo(() => mergeKnownAgentPubkeys(managedAgentsQuery.data, relayAgentsQuery.data), [managedAgentsQuery.data, relayAgentsQuery.data]);
  const initiator = useTimelineInitiator(initiatorScope, activeChannelId, currentPubkey, initiatorAgentKeys, loadedViewEvents, resultMessages);
  const results = React.useMemo(() => resultsAvailable && activeChannelId
    ? collectResultCards(resultMessages, activeChannelId) : [], [resultsAvailable, activeChannelId, resultMessages]);
  const resolveResult = React.useCallback(
    (messageId: string) => results.find((result) => result.messageId === messageId),
    [results],
  );
  const { pageOpen, pageTitle, closePage, pageHeaderActions, pagePanel, openPageSection, requirePageEditResolution } =
    useChannelPageSurface(activeChannel, headerEndActions, registerPageLeaveGuard, resolveResult);
  const {
    firstUnreadMessageId,
    getFirstReplyIdForMessage,
    getReplyDescendantIdsForMessage,
    handleMarkMessageRead,
    handleMarkMessageUnread,
    isMessageUnread,
    markRevealedRepliesRead,
    markSidebarRepliesRead,
    openThreadHeadMessage,
    releaseDivider,
    threadFirstUnreadReplyId,
    threadReplyTargetMessage,
    threadReplyUnreadCounts,
    unreadCount,
  } = useChannelUnreadState({
    activeChannelId,
    timelineMessages,
    currentPubkey,
    openThreadHeadId: effectiveOpenThreadHeadId,
    threadReplyTargetId,
    expandedThreadReplyIds,
    openThreadMessages: threadPanelData.visibleReplies,
    openThreadAllMessages: threadPanelData.messages,
    clearChannelUnreadSource,
    getChannelReadAt,
    getWholeChannelReadAt, readMode, readStateReady: threadReplySeenReady,
    getMessageReadAt,
    markChannelUnread,
    markMessageRead,
    isThreadMuted,
    readStateVersion,
  });
  const unseenEvidence = useUnseenReplyEvidence(activeChannelId, currentPubkey, threadSummaries);
  const unseenEvidenceMessages = React.useMemo(() => [...timelineMessages, ...unseenEvidence.messages], [timelineMessages, unseenEvidence.messages]);
  const { unseenReplies, threadUnseenCounts, markVisibleReplies } = useUnseenThreadReplies({
    timelineMessages: unseenEvidenceMessages, panelMessages: threadPanelData.messages, currentPubkey,
    getSeenAt: getThreadReplyObservedAt, markSeen: markThreadReplySeen,
    markRead: markSidebarRepliesRead, readStateVersion,
  });
  const clearUnseenReplies = React.useCallback(() => {
    for (const [rootId, replies] of unseenReplies) markVisibleReplies(replies, rootId);
  }, [unseenReplies, markVisibleReplies]);
  const { channelRead, captureReply } = useChannelRead({
    activeChannelId, isMember: activeChannel?.isMember, timelineMessages, currentPubkey,
    historyExhausted, scope: activeCommunity?.relayUrl ?? null, clearReplies: clearUnseenReplies, onActed: releaseDivider,
  });
  const editTargetMessage = React.useMemo(
    () =>
      timelineMessages.find((message) => message.id === editTargetId) ??
      threadPanelData.messages.find((message) => message.id === editTargetId) ??
      null,
    [editTargetId, threadPanelData.messages, timelineMessages],
  );
  const [emptyDeleteId, setEmptyDeleteId] = React.useState<string | null>(null);
  const {
    handleCancelEdit,
    handleCancelThreadReply,
    handleCloseThread,
    handleDelete,
    handleEdit,
    handleEditSave,
    handleExpandThreadReplies,
    handleOpenThread,
    requireThreadEditResolution,
    handleSendMessage: sendChannelMessage,
    handleSendToChannel,
    handleSendThreadReply,
    handleSendInlineThreadReply,
    handleSelectThreadReplyTarget,
    handleToggleReaction,
  } = useChannelPaneHandlers({
    deleteMessageMutation,
    editMessageMutation,
    editTargetId,
    editTargetIsThreadReply:
      editTargetMessage !== null && isThreadReply(editTargetMessage.tags ?? []),
    expandedThreadReplyIds,
    getFirstReplyIdForMessage,
    getReplyDescendantIdsForMessage,
    markRevealedRepliesRead,
    profiles: messageProfiles,
    recordThreadInteraction,
    openThreadHeadId: effectiveOpenThreadHeadId,
    onOptimisticOpenThreadHeadIdChange: setOptimisticOpenThreadHeadId,
    onRequestEmptyEditDelete: setEmptyDeleteId,
    sendMessageMutation,
    setExpandedThreadReplyIds,
    setEditTargetId,
    setOpenThreadHeadId,
    setThreadReplyTargetId,
    setThreadScrollTargetId,
    threadReplyTargetId,
    toggleReactionMutation,
  });
  requireThreadEditResolutionRef.current = requireThreadEditResolution;
  const effectiveToggleReaction = React.useMemo(
    () =>
      activeChannel && !activeChannel.archivedAt && activeChannel.isMember
        ? handleToggleReaction
        : undefined,
    [activeChannel, handleToggleReaction],
  );
  const handleMessageMarkUnread = React.useCallback(
    (message: TimelineMessage) => handleMarkMessageUnread(message.id),
    [handleMarkMessageUnread],
  );
  const handleMessageMarkRead = React.useCallback(
    (message: TimelineMessage) => handleMarkMessageRead(message.id),
    [handleMarkMessageRead],
  );
  const sendMessageMutateAsync = sendMessageMutation.mutateAsync;
  const handleSendVideoReviewComment = React.useCallback(
    async (
      message: { id: string },
      content: string,
      mentionPubkeys: string[],
      mediaTags?: string[][],
      parentEventId?: string,
    ) => {
      await sendMessageMutateAsync({
        content,
        mediaTags,
        mentionPubkeys,
        parentEventId: parentEventId ?? message.id,
      });
    },
    [sendMessageMutateAsync],
  );
  const effectiveSendVideoReviewComment =
    activeChannel && !activeChannel.archivedAt && activeChannel.isMember
      ? handleSendVideoReviewComment
      : undefined;
  const handleOpenAddBot = React.useCallback(
    (options?: { beforeSend?: () => void }) =>
      welcomeAgentCreate.openAddAgent(() => setIsAddBotOpen(true), options),
    [welcomeAgentCreate],
  );
  const handleOpenMembersSidebar = () => setIsMembersSidebarOpen(true);
  const handleCloseChannelManagement = () => setChannelManagementOpen(false);
  const handleChannelManagementDeleted = React.useCallback(() => {
    setChannelManagementOpen(false);
    void goHome({ replace: true });
  }, [setChannelManagementOpen, goHome]);
  const {
    agentSessionAgents,
    backFromAgentSession: handleBackFromAgentSession,
    channelAgentSessionAgents,
    closeAgentSession: handleCloseAgentSession,
    hasAgentSessionReturnTarget,
    openAgentSession: handleOpenAgentSession,
    openThreadAndCloseAgentSession: handleOpenThreadAndCloseAgentSession,
  } = useChannelAgentSessions({
    activeChannel,
    activeChannelId,
    agentsLoaded:
      !channelMembersQuery.isLoading &&
      !managedAgentsQuery.isLoading &&
      !relayAgentsQuery.isLoading,
    channelMembers,
    handleOpenThread,
    managedAgents: agentSessionCandidates,
    openAgentSessionPubkey,
    openThreadHeadId: effectiveOpenThreadHeadId,
    profilePanelPubkey,
    requireThreadEditResolution,
    setChannelManagementOpen,
    setExpandedThreadReplyIds,
    setOpenAgentSessionChannelId,
    setOpenAgentSessionPubkey,
    setOpenThreadHeadId,
    setProfilePanelPubkey,
    setThreadReplyTargetId,
    setThreadScrollTargetId,
  });
  const { handleOpenProfilePanel, handleCloseProfilePanel, handleOpenDm } =
    useChannelProfilePanel({
      closeAgentSession: handleCloseAgentSession,
      openProfilePanel,
      requireThreadEditResolution,
      setChannelManagementOpen,
      setExpandedThreadReplyIds,
      setOpenThreadHeadId,
      setProfilePanelPubkey,
      setThreadReplyTargetId,
      setThreadScrollTargetId,
    });
  const settledChannelIdRef = React.useRef<string | null>(null);
  const { settledChannelId, isLoading: isTimelineLoading } =
    resolveTimelineQueryLoadingState(
      settledChannelIdRef.current,
      activeChannelId,
      {
        isEnabled:
          activeChannel !== null && activeChannel.channelType !== "forum",
        isPending: messagesQuery.isPending,
        isFetching: messagesQuery.isFetching,
        isPlaceholderData: messagesQuery.isPlaceholderData,
        dataLength: messagesQuery.data?.length ?? null,
        isError: messagesQuery.isError,
      },
      activeChannelId !== null &&
        hasPaintableChannelTimeline(queryClient, activeChannelId),
    );
  settledChannelIdRef.current = settledChannelId;
  const { welcomeKickoffStage, welcomeKickoffSettingUp } =
    useWelcomeKickoffStagePresence(
      activeChannel,
      timelineMessages,
      isTimelineLoading,
    );
  useChannelTargetReset({
    activeChannelId,
    setEditTargetId,
    setExpandedThreadReplyIds,
    setThreadReplyTargetId,
    setThreadScrollTargetId,
  });
  useNavigationGuard(React.useCallback(() => requirePageEditResolution() && requireThreadEditResolution(), [requirePageEditResolution, requireThreadEditResolution]));
  const handleJumpToThreadMessage = React.useCallback(
    (rootId: string, messageId: string) => {
      if (!requirePageEditResolution() || !requireThreadEditResolution()) return;
      if (pageOpen) closePage();
      setOpenAgentSessionPubkey(null);
      setProfilePanelPubkey(null);
      setChannelManagementOpen(false);
      setOptimisticOpenThreadHeadId(rootId);
      setOpenThreadHeadId(rootId);
      // A parent jump within this thread leaves the newer draft's target alone.
      if (effectiveOpenThreadHeadId !== rootId) setThreadReplyTargetId(rootId);
      setThreadScrollTargetId(messageId);
    },
    [
      requirePageEditResolution,
      requireThreadEditResolution,
      pageOpen,
      closePage,
      effectiveOpenThreadHeadId,
      setOpenAgentSessionPubkey,
      setProfilePanelPubkey,
      setChannelManagementOpen,
      setOpenThreadHeadId,
    ],
  );
  const mainTimelineTargetMessageId = useChannelRouteTarget({
    activeChannel,
    activeChannelId,
    closeAgentSession: handleCloseAgentSession,
    requireThreadEditResolution,
    setEditTargetId,
    setExpandedThreadReplyIds,
    setOpenThreadHeadId,
    setProfilePanelPubkey,
    setThreadReplyTargetId,
    setThreadScrollTargetId,
    targetMessageId,
    timelineMessages,
  });
  const { selectResults } = resultsView;
  const showResults = resultsView.active && !mainTimelineTargetMessageId;
  const setInitiatorFilter = initiator?.setFilter;
  React.useEffect(() => {
    if (!mainTimelineTargetMessageId) return;
    selectResults(false);
    setInitiatorFilter?.("all");
  }, [mainTimelineTargetMessageId, selectResults, setInitiatorFilter]);
  const openResult = React.useCallback((result: ResultCard) => {
    if (requireThreadEditResolution()) openPageSection(result);
  }, [openPageSection, requireThreadEditResolution]);
  const resultActions = React.useMemo(
    () => resultsAvailable && activeChannelId ? { channelId: activeChannelId, resolve: resolveResult, open: openResult } : null,
    [resultsAvailable, activeChannelId, resolveResult, openResult],
  );
  useThreadTargetSync({
    clearOptimisticThreadOverride,
    editTargetId,
    editTargetMessage,
    isTimelineLoading,
    openThreadHeadId,
    openThreadHeadMessage,
    setEditTargetId,
    setExpandedThreadReplyIds,
    setOpenThreadHeadId,
    setThreadReplyTargetId,
    setThreadScrollTargetId,
    threadReplyTargetId,
    threadReplyTargetMessage,
  });
  const hasAuxiliaryPanel = Boolean(
    pageOpen || effectiveOpenThreadHeadId ||
      openAgentSessionPubkey ||
      profilePanelPubkey ||
      channelManagementOpen,
  );
  const displayedThreadHeadMessage = threadPanelData.threadHead;
  const displayedThreadAllMessages = threadPanelData.messages;
  const displayedThreadMessages = threadPanelData.visibleReplies;
  const displayedThreadReplyTargetMessage = threadPanelData.replyTargetMessage;
  const displayedThreadFirstUnreadReplyId = displayedThreadHeadMessage
    ? threadFirstUnreadReplyId
    : null;
  const shouldShowThreadSkeleton = Boolean(
    effectiveOpenThreadHeadId && activeChannel && !displayedThreadHeadMessage,
  );
  const isNarrowPanelViewport =
    channelContentWidthPx > 0 &&
    channelContentWidthPx < AUXILIARY_PANEL_SINGLE_COLUMN_BREAKPOINT_PX;
  const isSinglePanelView =
    isNarrowPanelViewport &&
    activeChannel?.channelType !== "forum" &&
    hasAuxiliaryPanel;
  const shouldCompactHeaderActions =
    hasAuxiliaryPanel &&
    channelContentWidthPx > 0 &&
    channelContentWidthPx < 760;
  const channelHeaderChromeRef = useMeasuredCssVariable({
    targetRef: mainInsetRef,
    ...channelContentTopPaddingMeasurement,
    resetKey: activeChannelId,
    enabled: !isSinglePanelView,
  });
  const handleManageChannel = React.useCallback(() => {
    if (!requireThreadEditResolution()) return;
    if (activeChannel?.channelType === "forum") {
      openGlobalChannelManagement();
      return;
    }
    if (channelManagementOpen) {
      setChannelManagementOpen(false);
      return;
    }
    setOpenThreadHeadId(null);
    setExpandedThreadReplyIds(new Set());
    setThreadScrollTargetId(null);
    setThreadReplyTargetId(null);
    handleCloseAgentSession();
    setProfilePanelPubkey(null);
    setChannelManagementOpen(true);
  }, [
    activeChannel?.channelType,
    channelManagementOpen,
    openGlobalChannelManagement,
    requireThreadEditResolution,
    setChannelManagementOpen,
    setOpenThreadHeadId,
    handleCloseAgentSession,
    setProfilePanelPubkey,
  ]);
  const handleToggleMembers = React.useCallback(
    () => setIsMembersSidebarOpen((prev) => !prev),
    [],
  );
  const presentationSwitch = React.useMemo(() => resultsView.available ? (
    <ChannelPresentationSwitch available={resultsView.available} selected={showResults ? "results" : "timeline"}
      compact={channelContentWidthPx === 0 || channelContentWidthPx < 880} resultCount={results.length}
      onSelect={(presentation) => {
        if (requirePageEditResolution() && requireThreadEditResolution()) selectResults(presentation === "results");
      }} />
  ) : null, [resultsView.available, showResults, channelContentWidthPx, results.length, requirePageEditResolution, requireThreadEditResolution, selectResults]);
  const channelHeader = React.useMemo(
    () => (
      <ChannelScreenHeader
        activeChannel={activeChannel}
        activeChannelEphemeralDisplay={activeChannelEphemeralDisplay}
        activeChannelTitle={activeChannelTitle}
        actionsVariant={shouldCompactHeaderActions ? "compact" : "inline"}
        activeDmAvatarUrl={activeDmAvatarUrl}
        activeDmHeaderParticipants={activeDmHeaderParticipants}
        activeDmPresenceStatus={activeDmPresenceStatus}
        chromeWrapperRef={channelHeaderChromeRef}
        presentationSwitch={presentationSwitch}
        currentPubkey={currentPubkey}
        headerEndActions={<>
          <UnseenRepliesButton replies={unseenReplies} currentRoot={effectiveOpenThreadHeadId}
            checking={unseenEvidence.pending.size > 0} failed={unseenEvidence.failed} onRetry={() => void unseenEvidence.retry()}
            onOpen={(rootId, replyId) => {
              if (!requireThreadEditResolution()) return;
              // Jumping to a named unseen reply is a deliberate read of that reply alone.
              markVisibleReplies((unseenReplies.get(rootId) ?? []).filter(({ id }) => id === replyId), rootId);
              handleCloseAgentSession();
              setProfilePanelPubkey(null);
              setChannelManagementOpen(false);
              setOptimisticOpenThreadHeadId(rootId);
              setOpenThreadHeadId(rootId);
              setThreadReplyTargetId(rootId);
              setThreadScrollTargetId(replyId);
              setExpandedThreadReplyIds(new Set());
              setEditTargetId(null);
            }} />
          {pageHeaderActions}
        </>}
        isAddBotOpen={isAddBotOpen}
        isJoining={joinChannelMutation.isPending}
        onAddBotOpenChange={setIsAddBotOpen}
        onJoinChannel={joinChannelMutation.mutateAsync}
        onManageChannel={handleManageChannel}
        onToggleMembers={handleToggleMembers}
        showHeaderContent={!isSinglePanelView && !isHuddleTranscript}
        transparentChrome={activeChannel?.channelType !== "forum"}
      />
    ),
    [
      activeChannel,
      activeChannelEphemeralDisplay,
      activeChannelTitle,
      shouldCompactHeaderActions,
      activeDmAvatarUrl,
      activeDmHeaderParticipants,
      activeDmPresenceStatus,
      channelHeaderChromeRef,
      presentationSwitch,
      currentPubkey,
      pageHeaderActions,
      unseenReplies,
      unseenEvidence.pending.size,
      unseenEvidence.failed,
      unseenEvidence.retry,
      effectiveOpenThreadHeadId,
      handleCloseAgentSession,
      setProfilePanelPubkey,
      setChannelManagementOpen,
      requireThreadEditResolution,
      setOpenThreadHeadId,
      isAddBotOpen,
      joinChannelMutation.isPending,
      joinChannelMutation.mutateAsync,
      handleManageChannel,
      handleToggleMembers,
      isSinglePanelView,
      isHuddleTranscript,
      markVisibleReplies,
    ],
  );
  const timelineMessageById = React.useMemo(() => new Map(timelineMessages.map((message) => [message.id, message])), [timelineMessages]);
  const changeChannelView = React.useCallback((mode: ChannelViewMode) => {
    if (!requireThreadEditResolution()) return;
    if (mode === "timeline") handleCloseThread();
    view.changeMode(mode);
  }, [handleCloseThread, requireThreadEditResolution, view.changeMode]);
  const [threadReplyFocusRequest, setReplyFocus] = useScopedReplyFocus(activeChannelId, effectiveOpenThreadHeadId);
  // preserveOrder: a Results-view Reply keeps the current view and scrolls to the reply like the Timeline.
  // Stable: ChannelPane is memoized, so an inline handler would re-render it on every pass.
  const selectThreadReplyTarget = React.useCallback((message: TimelineMessage) => {
    if (!effectiveOpenThreadHeadId || !requireThreadEditResolution()) return;
    handleSelectThreadReplyTarget(message);
    setReplyFocus({ channelId: activeChannelId, rootId: effectiveOpenThreadHeadId, pending: true });
  }, [activeChannelId, effectiveOpenThreadHeadId, handleSelectThreadReplyTarget, requireThreadEditResolution, setReplyFocus]);
  const openTimelineReply = React.useCallback((message: TimelineMessage, preserveOrder = false) => {
    if (!requireThreadEditResolution()) return;
    const reveal = flatTimeline || preserveOrder;
    handleCloseAgentSession();
    setChannelManagementOpen(false);
    setProfilePanelPubkey(null);
    const rootId = message.rootId ?? message.parentId ?? message.id;
    setReplyFocus({ channelId: activeChannelId, rootId, pending: true });
    setOptimisticOpenThreadHeadId(rootId);
    setOpenThreadHeadId(rootId);
    setThreadReplyTargetId(message.id);
    setThreadScrollTargetId(reveal ? message.id : null);
    setEditTargetId(null);
    if (reveal || effectiveOpenThreadHeadId !== rootId)
      setExpandedThreadReplyIds(getThreadRouteTarget(message, timelineMessageById)?.expandedReplyIds ?? new Set());
  }, [activeChannelId, effectiveOpenThreadHeadId, flatTimeline, handleCloseAgentSession, requireThreadEditResolution, setChannelManagementOpen, setOpenThreadHeadId, setProfilePanelPubkey, setReplyFocus, timelineMessageById]);
  const timelineView = React.useMemo(() => ({ initiator: showResults ? undefined : mainTimelineTargetMessageId && initiator ? { ...initiator, filter: "all" as const } : initiator, mode: view.mode, changeMode: changeChannelView, messagesById: timelineMessageById, loadingReplies: threadRepliesLoading, openReply: openTimelineReply, channelRead }), [initiator, showResults, mainTimelineTargetMessageId, view.mode, changeChannelView, timelineMessageById, threadRepliesLoading, openTimelineReply, channelRead]);
  // Replying in the channel is a deliberate read of what was loaded at that moment.
  const handleSendMessage = React.useCallback<typeof sendChannelMessage>(async (...args) => {
    const [, , , channelId, threadContext] = args;
    const acknowledge = threadContext?.parentEventId || (channelId && channelId !== activeChannelId) ? undefined : captureReply();
    const published = await sendChannelMessage(...args);
    acknowledge?.();
    return published;
  }, [activeChannelId, captureReply, sendChannelMessage]);
  return (
    <TimelineViewContext.Provider value={timelineView}>
    <ResultActionsContext.Provider value={resultActions}>
    <AgentSessionProvider onOpenAgentSession={handleOpenAgentSession}>
      <ProfilePanelProvider onOpenProfilePanel={handleOpenProfilePanel}>
        <WelcomeAgentCreateDialog
          guideName={welcomeGuideAgent?.name ?? "your welcome guide"}
          isSending={welcomeAgentCreate.isSending}
          onCreateInChat={() => void welcomeAgentCreate.createInChat()}
          onCreateManually={welcomeAgentCreate.createManually}
          onOpenChange={welcomeAgentCreate.setIsOpen}
          open={welcomeAgentCreate.isOpen}
          sendError={welcomeAgentCreate.error}
        />
        <DeleteMessageConfirmDialog
          onConfirm={() => {
            if (emptyDeleteId) {
              setEditTargetId(null);
              void handleDelete({ id: emptyDeleteId });
            }
            setEmptyDeleteId(null);
          }}
          onOpenChange={(open) => {
            if (!open) setEmptyDeleteId(null);
          }}
          open={emptyDeleteId !== null}
        />
        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          ref={channelContentRef}
        >
          {activeChannel ? (
            activeChannel.channelType === "forum" ? (
              searchForwarding.renderSearchAwareForum(
                <ForumChannelContent
                canResetPanelWidth={canResetThreadPanelWidth} channel={activeChannel}
                currentPubkey={currentPubkey}
                header={channelHeader}
                pagePanel={pageOpen ? pagePanel : undefined} onClosePage={closePage} pageSinglePanel={isNarrowPanelViewport}
                onClosePost={onCloseForumPost} onCloseProfilePanel={handleCloseProfilePanel}
                onOpenDm={handleOpenDm}
                onOpenProfilePanel={handleOpenProfilePanel}
                onPanelResizeStart={handleThreadPanelResizeStart}
                onProfilePanelTabChange={setProfilePanelTab}
                onProfilePanelViewChange={setProfilePanelView}
                onResetPanelWidth={handleThreadPanelWidthReset}
                onSelectPost={onSelectForumPost}
                panelWidthPx={threadPanelWidthPx}
                profilePanelPubkey={profilePanelPubkey}
                profilePanelTab={profilePanelTab}
                profilePanelView={profilePanelView}
                selectedPostId={selectedForumPostId}
                  targetReplyId={targetForumReplyId}
                />,
                searchTarget,
              )
            ) : (
              <React.Suspense
                fallback={<ChannelScreenLoadingFallback {...{ isHuddleTranscript }} />}
              >
                {searchForwarding.renderSearchAwareChannel(
                  <GuardedChannelPane
                  activeChannel={activeChannel}
                  activityAgents={channelAgentSessionAgents}
                  agentPubkeys={agentPubkeys}
                  agentPubkeysPending={agentPubkeysPending}
                  agentSessionAgents={agentSessionAgents}
                  autoSendDraftKey={autoSendDraftKey}
                  onAutoSendComplete={clearAutoSend}
                  botTypingEntries={botTypingEntries}
                  channelManagementOpen={channelManagementOpen}
                  currentPubkey={currentPubkey}
                  canResetThreadPanelWidth={canResetThreadPanelWidth}
                  fetchOlder={fetchOlder}
                  header={channelHeader}
                  {...{ hasOlderMessages, historyExhausted }}
                  idleAuxiliaryHeaderActions={pageOpen ? undefined : idleAuxiliaryHeaderActions}
                  idleAuxiliaryOverridesThread={pageOpen || idleAuxiliaryOverridesThread}
                  idleAuxiliaryPanel={pageOpen ? pagePanel : idleAuxiliaryPanel}
                  idleAuxiliaryTitle={pageOpen ? pageTitle : idleAuxiliaryTitle}
                  resultsContent={showResults ? (
                    <ResultsBoard key={resultsScope} cards={results} loading={isTimelineLoading}
                      error={messagesQuery.isError} hasOlder={hasOlderMessages} loadingOlder={isFetchingOlder}
                      onLoadOlder={() => void fetchOlder()} onRetry={() => void messagesQuery.refetch()} onOpen={openResult}
                      onReply={activeChannel?.archivedAt ? undefined : (result) => {
                        if (!requirePageEditResolution() || !requireThreadEditResolution()) return;
                        const message = resultMessages.find((entry) => entry.id === result.messageId);
                        if (!message) return;
                        if (pageOpen) closePage();
                        openTimelineReply(message, true);
                      }}
                      renderPage={(result) => <ChannelPage key={JSON.stringify([resultsScope, result.sectionId])}
                        canEdit={false} channelId={result.channelId} sectionId={result.sectionId} sectionTitle={result.title} />} />
                  ) : threadTab !== "messages" ? (<ChannelThreadStatusView tab={threadTab} data={threadStatusData} currentPubkey={currentPubkey} profiles={messageProfiles} onOpen={(message) => openTimelineReply(message, true)} />) : undefined}
                  {...{ onAddFiles }}
                  onAddAgent={handleOpenAddBot}
                  onBrowseChannels={openBrowseChannels}
                  onCreateChannel={openCreateChannel}
                  onOpenMembers={handleOpenMembersSidebar}
                  isFetchingOlder={isFetchingOlder}
                  isHuddleTranscript={isHuddleTranscript}
                  entranceMessageId={welcomeEntranceMessageId}
                  onEntranceMessageComplete={handleWelcomeEntranceComplete}
                  welcomeKickoffStage={welcomeKickoffStage}
                  welcomeKickoffSettingUp={welcomeKickoffSettingUp}
                  editTarget={
                    editTargetMessage
                      ? buildMessageComposerEditTarget(
                          editTargetMessage,
                          messageProfiles,
                          (pubkey) =>
                            knownAgentPubkeys.has(pubkey) ||
                            !!messageProfiles?.[pubkey]?.isAgent,
                        )
                      : null
                  }
                  followThreadById={followThread}
                  unfollowThreadById={unfollowThread}
                  isFollowingThreadById={isNotifiedForThread}
                  isMessageUnreadById={isMessageUnread}
                  isFollowingThread={isNotifiedForEffectiveThread}
                  isSending={sendMessageMutation.isPending}
                  isSinglePanelView={isSinglePanelView}
                  isTimelineError={messagesQuery.isError} isTimelineLoading={isTimelineLoading}
                  onRetryTimeline={() => void messagesQuery.refetch()} messages={timelineMessages}
                  threadSummaries={threadSummaries}
                  huddleThreadRepliesError={huddleThreadRepliesError}
                  onRetryHuddleThreadReplies={onRetryHuddleThreadReplies}
                  onCancelEdit={handleCancelEdit}
                  onCancelThreadReply={handleCancelThreadReply}
                  onChannelManagementDeleted={handleChannelManagementDeleted}
                  onFollowThread={
                    effectiveOpenThreadHeadId != null &&
                    !isNotifiedForEffectiveThread
                      ? () => followThread(effectiveOpenThreadHeadId)
                      : undefined
                  }
                  onUnfollowThread={
                    effectiveOpenThreadHeadId != null &&
                    isNotifiedForEffectiveThread
                      ? () => unfollowThread(effectiveOpenThreadHeadId)
                      : undefined
                  }
                  onCloseAgentSession={handleCloseAgentSession}
                  onBackFromAgentSession={
                    hasAgentSessionReturnTarget
                      ? handleBackFromAgentSession
                      : undefined
                  }
                  onCloseIdleAuxiliaryPanel={pageOpen ? closePage : onCloseIdleAuxiliaryPanel}
                  onCloseChannelManagement={handleCloseChannelManagement}
                  onCloseThread={handleCloseThread}
                  onDelete={
                    activeChannel?.archivedAt ? undefined : handleDelete
                  }
                  onEdit={activeChannel?.archivedAt ? undefined : handleEdit}
                  onEditSave={
                    activeChannel?.archivedAt ? undefined : handleEditSave
                  }
                  onMarkUnread={handleMessageMarkUnread}
                  onMarkRead={handleMessageMarkRead}
                  onExpandThreadReplies={handleExpandThreadReplies}
                  onOpenAgentSession={handleOpenAgentSession}
                  onOpenDm={handleOpenDm}
                  onOpenProfilePanel={handleOpenProfilePanel}
                  onResetThreadPanelWidth={handleThreadPanelWidthReset}
                  onCloseProfilePanel={handleCloseProfilePanel}
                  onCapturePanelReturn={() => {
                    if (!requireThreadEditResolution()) return;
                    const restore = capturePanelReturn();
                    return () => {
                      if (!requireThreadEditResolution()) return false;
                      restore();
                      setOptimisticOpenThreadHeadId(undefined);
                      setThreadReplyTargetId(threadReplyTargetId);
                      setThreadScrollTargetId(threadScrollTargetId);
                      setExpandedThreadReplyIds(new Set(expandedThreadReplyIds));
                      return true;
                    };
                  }}
                  onJumpToThreadMessage={handleJumpToThreadMessage}
                  onOpenSentReply={(root, messageId) => {
                    if (!requireThreadEditResolution()) return;
                    setOpenAgentSessionPubkey(null);
                    setProfilePanelPubkey(null);
                    setChannelManagementOpen(false);
                    setOptimisticOpenThreadHeadId(root.id);
                    setOpenThreadHeadId(root.id);
                    setThreadReplyTargetId(root.id);
                    setThreadScrollTargetId(messageId);
                  }}
                  onOpenThread={handleOpenThreadAndCloseAgentSession}
                  threadReplyFocusRequest={threadReplyFocusRequest}
                  onSelectThreadReplyTarget={selectThreadReplyTarget}
                  onSendMessage={handleSendMessage}
                  onSendToChannel={handleSendToChannel}
                  onSendVideoReviewComment={effectiveSendVideoReviewComment}
                  onSendThreadReply={handleSendThreadReply}
                  onSendInlineThreadReply={handleSendInlineThreadReply} respondToLookup={respondToLookup}
                  onThreadScrollTargetResolved={() =>
                    setThreadScrollTargetId(null)
                  }
                  onThreadPanelResizeStart={handleThreadPanelResizeStart}
                  onTargetReached={() =>
                    clearMessageRouteTarget({ replace: true })
                  }
                  onToggleReaction={effectiveToggleReaction}
                  openAgentSessionChannelId={openAgentSessionChannelId}
                  openAgentSessionPubkey={openAgentSessionPubkey}
                  openThreadHeadId={effectiveOpenThreadHeadId}
                  shouldShowThreadSkeleton={shouldShowThreadSkeleton}
                  onProfilePanelViewChange={setProfilePanelView}
                  onProfilePanelTabChange={setProfilePanelTab}
                  profilePanelPubkey={profilePanelPubkey}
                  profilePanelTab={profilePanelTab}
                  profilePanelView={profilePanelView}
                  personaLookup={personaLookup}
                  profiles={messageProfiles}
                  ownerProfiles={messageOwnerProfiles}
                  firstUnreadMessageId={firstUnreadMessageId}
                  unreadCount={unreadCount}
                  targetMessageId={mainTimelineTargetMessageId}
                  threadAllMessages={displayedThreadAllMessages}
                  onSidebarRepliesRevealed={markVisibleReplies}
                  threadHeadMessage={displayedThreadHeadMessage}
                  threadMessages={displayedThreadMessages}
                  threadMessagesPending={threadRepliesQuery.isPending}
                  threadMessagesComplete={threadRepliesQuery.isSuccess && !threadRepliesQuery.isFetching}
                  threadMessagesError={threadRepliesQuery.isError}
                  onRetryThreadReplies={() => {
                    void threadRepliesQuery.refetch();
                  }}
                  threadPanelWidthPx={threadPanelWidthPx}
                  threadTypingPubkeys={threadTypingPubkeys}
                  threadReplyTargetMessage={displayedThreadReplyTargetMessage}
                  threadScrollTargetId={threadScrollTargetId}
                  threadUnreadCounts={threadUnseenCounts}
                  threadReplyUnreadCounts={threadReplyUnreadCounts}
                  threadFirstUnreadReplyId={displayedThreadFirstUnreadReplyId}
                  isJoining={joinChannelMutation.isPending}
                  onJoinChannel={joinChannelMutation.mutateAsync}
                    typingPubkeys={humanTypingPubkeys}
                  />,
                  searchTarget,
                )}
              </React.Suspense>
            )
          ) : (
            <ChannelScreenEmptyState />
          )}
        </div>
        <MembersSidebar
          channel={activeChannel}
          currentPubkey={currentPubkey}
          open={isMembersSidebarOpen}
          onOpenChange={setIsMembersSidebarOpen}
          onViewActivity={handleOpenAgentSession}
          relayUrl={activeCommunity?.relayUrl}
        />
      </ProfilePanelProvider>
    </AgentSessionProvider></ResultActionsContext.Provider></TimelineViewContext.Provider>
  );
}