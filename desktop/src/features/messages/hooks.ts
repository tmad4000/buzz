import { filterOutgoingLinkPreviewTags } from "@/shared/lib/linkPreviewSnapshot";
import { offlineNeedsConnection } from "@/shared/api/offlineConnection";
import { OfflineReadUnavailableError } from "@/shared/api/offlineRead";
import { offlineConnectionEpoch } from "@/shared/api/offlineConnection";
import {
  hydrateChannelHeadForNavigation,
  touchChannelHead,
} from "./lib/channelHeadCache";
import {
  CHANNEL_MESSAGES_STALE_MS,
  markChannelTimelineAuthoritative,
} from "./lib/channelTimelineAuthority";
import {
  isChannelWindowLatestIntent,
  markChannelWindowIntentOnly,
  recordChannelVisit,
} from "./lib/intentOnlyChannelWindows";
import { offlineCacheEnabled } from "@/shared/api/offlineCache";
import { useContext } from "react";
import { OutboxContext } from "./outbox/OutboxProvider";
import { enqueueOutbox } from "./outbox/runtime";
import { getRelayHttpUrl } from "@/shared/api/tauri";
import { useEffect, useEffectEvent } from "react";
import {
  onlineManager,
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import {
  channelMessagesKey,
  channelWindowKey,
  threadRepliesKey,
} from "@/features/messages/lib/messageQueryKeys";
import {
  buildReplyTags,
  getThreadReference,
  isBroadcastReply,
  normalizeMentionPubkeys,
  resolveReplyRootId,
} from "@/features/messages/lib/threading";
import {
  projectChannelWindowMessages,
  refreshChannelWindowMessages,
} from "@/features/messages/lib/projectChannelWindow";
import { reconcileChannelWindowMessages } from "@/features/messages/lib/channelWindowReconciliation";
import {
  channelHeadCacheScope,
  channelHeadHydration,
  consumeHydratedChannel,
} from "@/features/messages/lib/channelHeadCache";
import { storeChannelHeadCache } from "@/shared/api/tauriChannelHeadCache";
import {
  mergeMessages,
  mergeTimelineCacheMessages,
} from "@/features/messages/lib/messageMerge";

export { mergeMessages, mergeTimelineCacheMessages };
import { splitOutgoingTags } from "@/features/messages/lib/imetaMediaMarkdown";
import { messageMentionPubkeys } from "@/features/messages/lib/messageMentionPubkeys";
import { buildSentFromThreadTag } from "@/features/messages/lib/sentFromThread";
import {
  clearTimeoutState,
  recordTimeoutFromRejection,
} from "@/features/moderation/lib/timeoutStore";
import { relayClient, setVisibleChannel } from "@/shared/api/relayClient";
import { customEmojiQueryKey } from "@/features/custom-emoji/hooks";
import { channelsQueryKey } from "@/features/channels/hooks";
import { reactionEmojiUrl } from "@/shared/api/customEmoji";
import type { CustomEmoji } from "@/shared/lib/remarkCustomEmoji";
import {
  addReaction,
  deleteMessage,
  editMessage,
  removeReaction,
  sendChannelMessage,
} from "@/shared/api/tauri";
import { getChannelWindowEvents } from "@/shared/api/channelWindow";
import type { Channel, Identity, RelayEvent } from "@/shared/api/types";
// Same .mjs the renderer uses, so the cache-update projection can't drift
// from the on-render overlay.
import { noteChannelMembershipChange } from "@/shared/api/channelMembershipWrites";
import { applyEditTagOverlay } from "@/features/messages/lib/applyEditTagOverlay.mjs";
import {
  emptyChannelWindowStore,
  mapChannelWindowEvents,
  mergeLiveChannelWindowEvent,
  mergeLiveThreadSummary,
  replaceNewestChannelWindow,
  type ChannelWindowStore,
} from "@/features/messages/lib/channelWindowStore";
import {
  parseChannelWindowResponse,
  parseLiveThreadSummary,
} from "@/features/messages/lib/channelWindowResponse";
import {
  CHANNEL_AUX_EVENT_KINDS,
  CHANNEL_TIMELINE_CONTENT_KINDS,
  KIND_CHANNEL_THREAD_SUMMARY,
  KIND_STREAM_MESSAGE,
  KIND_SYSTEM_MESSAGE,
} from "@/shared/constants/kinds";

type MessageQueryContext = {
  optimisticId: string;
  previousMessages: RelayEvent[];
  previousWindow: ChannelWindowStore | undefined;
  channelId: string;
  queryKey: ReturnType<typeof channelMessagesKey>;
};

const CHANNEL_TIMELINE_KINDS = new Set<number>(CHANNEL_TIMELINE_CONTENT_KINDS);
const CHANNEL_AUX_KINDS = new Set<number>(CHANNEL_AUX_EVENT_KINDS);

export function resolveCachedReplyRootId(
  parentEventId: string,
  messageCaches: readonly RelayEvent[][],
): string | null {
  for (const messages of messageCaches) {
    if (messages.some((event) => event.id === parentEventId)) {
      return resolveReplyRootId(parentEventId, messages);
    }
  }
  return null;
}

/**
 * A loaded parent's own NIP-10 tags are authoritative: the relay derives the
 * root from them and rejects any other. A captured panel head is only a hint,
 * because a panel can be opened on a nested reply.
 */
export function resolveOutgoingRootId(
  parentEventId: string | null | undefined,
  capturedRootId: string | null | undefined,
  messageCaches: readonly RelayEvent[][],
): string | null {
  return (
    (parentEventId
      ? resolveCachedReplyRootId(parentEventId, messageCaches)
      : null) ??
    capturedRootId ??
    null
  );
}

export function createOptimisticMessage(
  channelId: string,
  content: string,
  identity: Identity,
  currentMessages: RelayEvent[],
  mentionPubkeys: string[] = [],
  parentEventId: string | null = null,
  mediaTags: string[][] = [],
  sentFromThreadRootId: string | null = null,
  sentFromThreadRootExcerpt: string | null = null,
  capturedRootId: string | null = null,
): RelayEvent {
  const localKey = `optimistic-${crypto.randomUUID()}`;
  const tags: string[][] = [];

  if (parentEventId) {
    tags.push(
      ...buildReplyTags(
        channelId,
        identity.pubkey,
        parentEventId,
        capturedRootId ?? resolveReplyRootId(parentEventId, currentMessages),
        mentionPubkeys,
      ),
    );
  } else {
    tags.push(["h", channelId]);
    tags.push(["p", identity.pubkey]);
    for (const pubkey of normalizeMentionPubkeys(
      mentionPubkeys,
      identity.pubkey,
    )) {
      tags.push(["p", pubkey]);
    }
  }

  for (const tag of filterOutgoingLinkPreviewTags(mediaTags, content.trim())) {
    tags.push(tag);
  }
  if (sentFromThreadRootId) {
    tags.push(
      buildSentFromThreadTag(sentFromThreadRootId, sentFromThreadRootExcerpt),
    );
  }

  return {
    id: localKey,
    localKey,
    pubkey: identity.pubkey,
    created_at: Math.floor(Date.now() / 1_000),
    kind: KIND_STREAM_MESSAGE,
    tags,
    content,
    sig: "",
    pending: true,
  };
}

/**
 * Resolves the effective target channel for a send operation.
 *
 * When `capturedChannelId` is supplied (non-null), the target is looked up from
 * `channelsCache` — this pins the send to the compose-time channel regardless
 * of any subsequent navigation. If the id is supplied but resolves to nothing,
 * returns `null` (caller should throw — don't silently fall back to the live
 * channel). When `capturedChannelId` is null, the caller didn't capture one and
 * the closed-over `fallbackChannel` is the intended target.
 *
 * Exported for unit testing.
 */
export function resolveEffectiveChannel(
  capturedChannelId: string | null | undefined,
  channelsCache: Channel[] | undefined,
  fallbackChannel: Channel | null,
): Channel | null {
  if (capturedChannelId == null) {
    return fallbackChannel;
  }
  return channelsCache?.find((c) => c.id === capturedChannelId) ?? null;
}

/**
 * Resolves a send target captured as either the channel object itself or its id.
 * A relay-returned channel remains authoritative even when the shared channel
 * list is temporarily stale and does not contain it.
 *
 * Exported for unit testing.
 */
export function resolveSendChannel(
  targetChannel: Channel | undefined,
  capturedChannelId: string | null | undefined,
  channelsCache: Channel[] | undefined,
  fallbackChannel: Channel | null,
): Channel | null {
  return (
    targetChannel ??
    resolveEffectiveChannel(capturedChannelId, channelsCache, fallbackChannel)
  );
}

/**
 * Resolves the thread reply target from a submit-time captured context or,
 * for callers that predate the capture pattern, from live refs.
 *
 * When `threadContext` is supplied (non-null), its values are used exclusively
 * — no live-ref reads occur. This is the race-free path: the context was
 * captured synchronously at submit time before any async awaits.
 *
 * When `threadContext` is null/undefined (legacy callers), falls back to
 * `liveReplyTargetId ?? liveThreadHeadId`.
 *
 * Returns null when no parentEventId can be resolved (caller should bail).
 */
export function resolveThreadReplyTarget(
  threadContext:
    | { parentEventId: string | null; threadHeadId: string | null }
    | null
    | undefined,
  liveReplyTargetId: string | null | undefined,
  liveThreadHeadId: string | null | undefined,
): { parentEventId: string; threadHeadId: string | null } | null {
  if (threadContext != null) {
    // Captured context: use exclusively — no ?? fallback to live refs.
    if (!threadContext.parentEventId) {
      return null;
    }
    return {
      parentEventId: threadContext.parentEventId,
      threadHeadId: threadContext.threadHeadId,
    };
  }
  // Legacy path: read from live refs.
  const parentEventId = liveReplyTargetId ?? liveThreadHeadId ?? null;
  if (!parentEventId) {
    return null;
  }
  return {
    parentEventId,
    threadHeadId: liveThreadHeadId ?? null,
  };
}

export function useChannelWindowQuery(channel: Channel | null) {
  const queryClient = useQueryClient();
  const queryKey = channelWindowKey(channel?.id ?? "none");
  return useQuery({
    enabled: channel !== null && channel.channelType !== "forum",
    queryKey,
    queryFn: () =>
      queryClient.getQueryData<ChannelWindowStore>(queryKey) ??
      emptyChannelWindowStore(),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function reconcileFetchedChannelWindow(
  queryClient: QueryClient,
  channelId: string,
  events: Awaited<ReturnType<typeof getChannelWindowEvents>>,
  previousMessages: RelayEvent[],
  signal: AbortSignal,
  offlineEpoch = offlineConnectionEpoch(),
  { persist = true }: { persist?: boolean } = {},
): RelayEvent[] {
  // Tauri invokes cannot be canceled after dispatch. A replacement refetch can
  // therefore win while this older request is still in flight. Never let that
  // canceled request commit its stale page into the authoritative window.
  signal.throwIfAborted();
  const windowKey = channelWindowKey(channelId);
  const page = parseChannelWindowResponse(events, channelId, null);
  const current =
    queryClient.getQueryData<ChannelWindowStore>(windowKey) ??
    emptyChannelWindowStore();
  const next = replaceNewestChannelWindow(current, page);
  // Flag before the write: the offline persister reacts to it.
  markChannelWindowIntentOnly(queryClient, channelId, !persist, {
    saveOwed: offlineCacheEnabled(),
  });
  queryClient.setQueryData(windowKey, next);
  if (offlineCacheEnabled()) {
    queryClient.setQueryData(["offline-snapshot", channelId], null);
    queryClient.setQueryData(["offline-live", channelId], offlineEpoch);
  }
  // Persisting a head marks the channel visited (boot hydration order and
  // the head-cache cap), so only an actual visit persists, never intent.
  const scope = persist ? channelHeadCacheScope(queryClient) : null;
  if (scope) {
    const capturedAt = Date.now();
    void storeChannelHeadCache(scope, channelId, events)
      .then(() => {
        if (!offlineCacheEnabled()) return;
        queryClient.setQueryData(["offline-cached-at", channelId], {
          savedAt: capturedAt,
        });
      })
      .catch((error) => {
        console.warn("Failed to persist channel head", channelId, error);
      });
  }
  return reconcileChannelWindowMessages(next, previousMessages);
}

const CHANNEL_MESSAGES_GC_MS = 60 * 60 * 1_000;

/**
 * The channel timeline query, shared by the mounted channel and by sidebar
 * prefetch (hover / keyboard focus), so a prefetched window is exactly the
 * cache entry the channel screen reads on click.
 */
export function channelMessagesQueryOptions(
  queryClient: QueryClient,
  channel: Channel | null,
  { persist = true }: { persist?: boolean } = {},
) {
  const queryKey = channelMessagesKey(channel?.id ?? "none");
  return {
    queryKey,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (!channel) throw new Error("No channel selected.");
      // Persisted heads seed asynchronously; wait for that seed so a channel
      // opened during boot takes the hydrated path instead of racing it with
      // a cold relay fetch.
      await channelHeadHydration(queryClient);
      if (offlineCacheEnabled())
        await hydrateChannelHeadForNavigation(queryClient, channel.id, {
          touch: persist,
        }).catch((error) =>
          console.warn("Offline head hydration failed", error),
        );
      if (consumeHydratedChannel(queryClient, channel.id)) {
        return queryClient.getQueryData<RelayEvent[]>(queryKey) ?? [];
      }
      if (offlineNeedsConnection()) throw new OfflineReadUnavailableError();
      const previousMessages =
        queryClient.getQueryData<RelayEvent[]>(queryKey) ?? [];
      const offlineEpoch = offlineConnectionEpoch();
      const events = await getChannelWindowEvents(
        channel.id,
        null,
        offlineCacheEnabled() ? 100 : 50,
      );
      const messages = reconcileFetchedChannelWindow(
        queryClient,
        channel.id,
        events,
        previousMessages,
        signal,
        offlineEpoch,
        // Decided when the window lands: a channel opened while its intent
        // prefetch was in flight shares that fetch, and is now a visit.
        {
          persist:
            persist ||
            (queryClient
              .getQueryCache()
              .find({ queryKey, exact: true })
              ?.getObserversCount() ?? 0) > 0,
        },
      );
      markChannelTimelineAuthoritative(queryClient, channel.id);
      return messages;
    },
    staleTime: CHANNEL_MESSAGES_STALE_MS,
    gcTime: CHANNEL_MESSAGES_GC_MS,
  };
}

export function useChannelMessagesQuery(channel: Channel | null) {
  const queryClient = useQueryClient();
  const visitedId =
    channel && channel.channelType !== "forum" ? channel.id : null;
  // Opening the channel is the visit, whether or not a refetch follows
  // (fresh after a hover, offline, failed): its window is visit data, and a
  // saved head a hover read untouched gets its touch.
  useEffect(() => {
    if (visitedId && recordChannelVisit(queryClient, visitedId))
      void touchChannelHead(queryClient, visitedId);
  }, [queryClient, visitedId]);
  const query = useQuery({
    ...channelMessagesQueryOptions(queryClient, channel),
    enabled: channel !== null && channel.channelType !== "forum",
  });
  // A hover never persists, so a visit over a window whose latest write was
  // an intent prefetch refetches it: the visit's own landing persists a fresh
  // head (native head cache, and the offline persister when on). The cached
  // rows stay on screen meanwhile. Declared after useQuery so its observer is
  // subscribed and the refetch counts as a visit. A fetch already in flight
  // (a joined prefetch) lands as the visit itself.
  useEffect(() => {
    if (!visitedId || !isChannelWindowLatestIntent(queryClient, visitedId))
      return;
    if (!onlineManager.isOnline() || offlineNeedsConnection()) return;
    const queryKey = channelMessagesKey(visitedId);
    if (queryClient.getQueryState(queryKey)?.fetchStatus === "fetching") return;
    void queryClient
      .invalidateQueries(
        { queryKey, exact: true, refetchType: "active" },
        { cancelRefetch: false },
      )
      .catch(() => {});
  }, [queryClient, visitedId]);
  return query;
}

/** Intent prefetches in flight at once per client; more waits for a click. */
const MAX_INTENT_PREFETCHES = 2;
const intentPrefetchesInFlight = new WeakMap<QueryClient, number>();

/**
 * Warm a channel's timeline before it is opened. No-op while its cache is
 * fresh (staleTime), so resting on a just-visited row costs nothing; React
 * Query dedupes against an in-flight fetch. Skipped while offline (a paused
 * fetch would hold its slot) and beyond MAX_INTENT_PREFETCHES. Never throws.
 *
 * Never touches a channel that is being read (its query has observers): a
 * stale refetch there would replace the scrolled-back pages with the newest
 * window. The window it fetches is not persisted; the visit itself persists.
 */
export function prefetchChannelMessages(
  queryClient: QueryClient,
  channel: Channel,
) {
  if (channel.channelType === "forum") return;
  if (!onlineManager.isOnline()) return;
  const observed = queryClient
    .getQueryCache()
    .find({ queryKey: channelMessagesKey(channel.id), exact: true })
    ?.getObserversCount();
  if (observed) return;
  const inFlight = intentPrefetchesInFlight.get(queryClient) ?? 0;
  if (inFlight >= MAX_INTENT_PREFETCHES) return;
  intentPrefetchesInFlight.set(queryClient, inFlight + 1);
  void queryClient
    .prefetchQuery(
      channelMessagesQueryOptions(queryClient, channel, { persist: false }),
    )
    .catch(() => {})
    .finally(() => {
      intentPrefetchesInFlight.set(
        queryClient,
        (intentPrefetchesInFlight.get(queryClient) ?? 1) - 1,
      );
    });
}

export function useChannelSubscription(channel: Channel | null) {
  const queryClient = useQueryClient();
  const channelId = channel?.id ?? null;
  const channelType = channel?.channelType ?? null;
  const refreshNewestWindow = useEffectEvent(async () => {
    if (!channelId) return;
    await refreshChannelWindowMessages(queryClient, channelId);
  });

  const appendMessage = useEffectEvent((event: RelayEvent) => {
    if (!channelId) return;
    if (event.kind === KIND_CHANNEL_THREAD_SUMMARY) {
      // Relay-pushed live badge recount — window-store overlay only, never a
      // timeline row (mirrors the page path, where 39005 is metadata).
      const parsed = parseLiveThreadSummary(event);
      if (!parsed) return;
      const windowKey = channelWindowKey(channelId);
      const current =
        queryClient.getQueryData<ChannelWindowStore>(windowKey) ??
        emptyChannelWindowStore();
      const next = mergeLiveThreadSummary(current, parsed.rootId, parsed.live);
      if (next !== current) queryClient.setQueryData(windowKey, next);
      return;
    }
    const isTimelineRow = CHANNEL_TIMELINE_KINDS.has(event.kind);
    const threadReference = isTimelineRow
      ? getThreadReference(event.tags)
      : null;
    if (threadReference?.parentId != null) {
      const rootId = threadReference?.rootId;
      if (rootId) {
        queryClient.setQueryData<RelayEvent[]>(
          threadRepliesKey(channelId, rootId),
          (current = []) => mergeMessages(current, event),
        );
      }
      if (!isBroadcastReply(event.tags)) return;
    }
    if (!isTimelineRow && !CHANNEL_AUX_KINDS.has(event.kind)) return;
    if (!isTimelineRow) {
      queryClient.setQueriesData<RelayEvent[]>(
        { queryKey: ["thread-replies", channelId] },
        (current = []) => mergeMessages(current, event),
      );
    }

    const windowKey = channelWindowKey(channelId);
    const current =
      queryClient.getQueryData<ChannelWindowStore>(windowKey) ??
      emptyChannelWindowStore();
    const next = mergeLiveChannelWindowEvent(current, event, isTimelineRow);
    if (next !== current) {
      queryClient.setQueryData(windowKey, next);
      projectChannelWindowMessages(queryClient, channelId);
    }

    if (event.kind === KIND_SYSTEM_MESSAGE) {
      try {
        const payload = JSON.parse(event.content) as { type?: string };
        if (
          payload.type === "member_joined" ||
          payload.type === "member_left" ||
          payload.type === "member_removed" ||
          payload.type === "admin_kick"
        ) {
          noteChannelMembershipChange(channelId);
          void queryClient.invalidateQueries({
            queryKey: ["channels"],
            exact: true,
          });
        }
      } catch {
        // Non-JSON system message — ignore.
      }
    }
  });

  // Notify the relay client which channel is currently visible so its live
  // subscriptions are replayed first on reconnect, reducing latency on
  // degraded networks.
  useEffect(() => {
    if (!channelId || channelType === "forum") return;
    setVisibleChannel(channelId);
    return () => {
      setVisibleChannel(null);
    };
  }, [channelId, channelType]);

  useEffect(() => {
    if (!channelId || channelType === "forum") {
      return;
    }

    let isDisposed = false;
    let cleanup: (() => Promise<void>) | undefined;
    const disposeReconnectListener = relayClient.subscribeToReconnects(() => {
      void refreshNewestWindow().catch((error) => {
        if (!isDisposed) {
          console.error(
            "Failed to refresh channel window after reconnecting",
            channelId,
            error,
          );
        }
      });
    });

    // The live subscription starts at "now", so it cannot close the gap
    // between the last page snapshot and subscription establishment. Always
    // refresh once subscription setup settles — on success because freshness
    // alone is not proof that no relay events landed in that interval, and on
    // failure because a hydrated channel has no other authoritative fetch:
    // the relay window endpoint may be healthy even when the live socket is
    // not, and the reconnect listener above re-syncs when it recovers.
    const refreshAfterSubscribe = (outcome: string) => {
      if (isDisposed) return;
      void refreshNewestWindow().catch((error) => {
        if (!isDisposed) {
          console.error(
            `Failed to refresh channel window after ${outcome}`,
            channelId,
            error,
          );
        }
      });
    };
    relayClient
      .subscribeToChannelLive(channelId, (event) => {
        if (!isDisposed) {
          appendMessage(event);
        }
      })
      .then(
        (dispose) => {
          if (isDisposed) {
            void dispose();
            return;
          }
          cleanup = dispose;
          refreshAfterSubscribe("subscribing");
        },
        (error) => {
          console.error("Failed to subscribe to channel", channelId, error);
          refreshAfterSubscribe("subscription failure");
        },
      );

    return () => {
      isDisposed = true;
      disposeReconnectListener();
      if (cleanup) {
        void cleanup();
      }
    };
  }, [channelId, channelType]);
}

export function useSendMessageMutation(
  channel: Channel | null,
  identity: Identity | undefined,
) {
  const queryClient = useQueryClient();
  const outboxScope = useContext(OutboxContext);

  const mutation = useMutation<
    RelayEvent,
    Error,
    {
      channelId?: string;
      targetChannel?: Channel;
      content: string;
      mentionPubkeys?: string[];
      parentEventId?: string | null;
      threadHeadId?: string | null;
      mediaTags?: string[][];
      forceRest?: boolean;
      sentFromThreadRootId?: string | null;
      sentFromThreadRootExcerpt?: string | null;
      transport?: "auto" | "http";
      expectedScope?: { relayUrl: string; signerPubkey: string };
      outbox?: import("./outbox/types").OutboxSubmission;
    },
    MessageQueryContext | undefined
  >({
    mutationFn: async ({
      channelId: capturedChannelId,
      targetChannel,
      content,
      mentionPubkeys,
      parentEventId,
      threadHeadId: capturedThreadHeadId,
      mediaTags,
      forceRest,
      sentFromThreadRootId,
      sentFromThreadRootExcerpt,
      transport = "auto",
      expectedScope,
      outbox,
    }) => {
      // Prefer a channel captured by the caller at compose time. Otherwise,
      // resolve a captured id from the shared channel cache so navigation
      // cannot redirect the message. Legacy callers without either value use
      // the closed-over `channel`.
      const effectiveChannel = resolveSendChannel(
        targetChannel,
        capturedChannelId,
        queryClient.getQueryData<Channel[]>(channelsQueryKey),
        channel,
      );

      if (effectiveChannel == null) {
        if (capturedChannelId != null) {
          throw new Error("Channel is no longer available.");
        }
        throw new Error("This channel does not support message sending yet.");
      }

      if (effectiveChannel.channelType === "forum") {
        throw new Error("This channel does not support message sending yet.");
      }

      if (!identity) {
        throw new Error("No identity available for sending messages.");
      }

      if (expectedScope && expectedScope.signerPubkey !== identity.pubkey) {
        throw new Error("Captured signer no longer matches the send identity.");
      }

      // `mediaTags` arrives as the merged outgoing tag set (imeta + NIP-30
      // emoji). Split it so each kind goes to its own validated Tauri arg —
      // emoji tags must NOT ride the imeta-only `media` channel (that gate
      // rejects any non-imeta prefix, which silently dropped emoji sends).
      const {
        mediaTags: imetaTags,
        emojiTags,
        mentionTags,
        linkPreviewTags: preparedLinkPreviewTags,
      } = splitOutgoingTags(mediaTags);
      const linkPreviewTags = filterOutgoingLinkPreviewTags(
        preparedLinkPreviewTags,
        content.trim(),
      );
      const recipientPubkeys = messageMentionPubkeys(
        effectiveChannel,
        identity.pubkey,
        mentionPubkeys,
      );
      if (sentFromThreadRootId && parentEventId) {
        throw new Error(
          "A thread message can only be sent as a top-level message.",
        );
      }

      const sentFromThreadTag = sentFromThreadRootId
        ? buildSentFromThreadTag(
            sentFromThreadRootId,
            sentFromThreadRootExcerpt,
          )
        : undefined;

      if (outbox) {
        const cachedMessages =
          queryClient.getQueryData<RelayEvent[]>(
            channelMessagesKey(effectiveChannel.id),
          ) ?? [];
        const threadCaches = queryClient
          .getQueriesData<RelayEvent[]>({
            queryKey: ["thread-replies", effectiveChannel.id],
          })
          .flatMap(([, events]) => (events ? [events] : []));
        const rootEventId = resolveOutgoingRootId(
          parentEventId,
          capturedThreadHeadId,
          [cachedMessages, ...threadCaches],
        );
        return enqueueOutbox(
          {
            channelId: effectiveChannel.id,
            channel: effectiveChannel,
            content: content.trim(),
            parentEventId: parentEventId ?? null,
            rootEventId,
            mentionPubkeys: recipientPubkeys,
            tags: [
              ...filterOutgoingLinkPreviewTags(mediaTags ?? [], content.trim()),
              ...(sentFromThreadTag ? [sentFromThreadTag] : []),
            ],
            relayUrl:
              outbox.scope?.relayUrl ||
              outboxScope.relayUrl ||
              (await getRelayHttpUrl()),
            signerPubkey: outbox.scope?.signerPubkey ?? identity.pubkey,
          },
          outbox,
        );
      }

      // Messages carrying media OR custom-emoji tags MUST go through REST so
      // the relay's tag validation runs. The WebSocket path emits no extra
      // tags, so emoji-only messages would otherwise lose their emoji tag.
      if (
        forceRest ||
        expectedScope ||
        transport === "http" ||
        parentEventId ||
        imetaTags.length > 0 ||
        emojiTags.length > 0 ||
        linkPreviewTags.length > 0
      ) {
        const cachedMessages =
          queryClient.getQueryData<RelayEvent[]>(
            channelMessagesKey(effectiveChannel.id),
          ) ?? [];
        const threadCaches = queryClient
          .getQueriesData<RelayEvent[]>({
            queryKey: ["thread-replies", effectiveChannel.id],
          })
          .flatMap(([, events]) => (events ? [events] : []));
        const suppliedRootEventId = resolveOutgoingRootId(
          parentEventId,
          capturedThreadHeadId,
          [cachedMessages, ...threadCaches],
        );
        const result = await sendChannelMessage(
          effectiveChannel.id,
          content,
          parentEventId ?? null,
          imetaTags,
          recipientPubkeys,
          undefined,
          emojiTags,
          mentionTags,
          linkPreviewTags,
          sentFromThreadTag,
          expectedScope?.relayUrl,
          expectedScope?.signerPubkey,
          suppliedRootEventId,
        );

        // Build tags matching relay-emitted shape: h, author p, mention ps, reply es, imeta, emoji.
        // For replies, buildReplyTags already includes ["p", author] and ["h", channel].
        // For non-replies (media-only), we add them ourselves.
        const replyTags = parentEventId
          ? buildReplyTags(
              effectiveChannel.id,
              identity.pubkey,
              parentEventId,
              result.rootEventId ?? parentEventId,
              recipientPubkeys,
            )
          : [];
        const baseTags = parentEventId
          ? replyTags // buildReplyTags includes h + author p + mention ps
          : [
              ["h", effectiveChannel.id],
              ["p", identity.pubkey],
            ]; // non-reply: add ourselves

        return {
          id: result.eventId,
          pubkey: identity.pubkey,
          created_at: result.createdAt,
          kind: KIND_STREAM_MESSAGE,
          tags: [
            ...baseTags,
            // For non-replies, add mention p-tags here (replies get them via buildReplyTags)
            ...(!parentEventId
              ? normalizeMentionPubkeys(recipientPubkeys, identity.pubkey).map(
                  (pk) => ["p", pk],
                )
              : []),
            ...imetaTags,
            ...emojiTags,
            ...mentionTags,
            ...linkPreviewTags,
            ...(sentFromThreadTag ? [sentFromThreadTag] : []),
          ],
          content: content.trim(),
          sig: "",
        };
      }

      return relayClient.sendMessage(
        effectiveChannel.id,
        content,
        recipientPubkeys,
        [...mentionTags, ...(sentFromThreadTag ? [sentFromThreadTag] : [])],
      );
    },
    onMutate: async ({
      expectedScope,
      outbox,
      channelId: capturedChannelId,
      targetChannel,
      content,
      mentionPubkeys,
      parentEventId,
      threadHeadId,
      mediaTags,
      sentFromThreadRootId,
      sentFromThreadRootExcerpt,
    }) => {
      // Scoped message actions do not project optimism or touch source drafts.
      if (outbox || expectedScope) return undefined;
      // Mirror mutationFn's target resolution so the optimistic message lands
      // in the cache for the same channel as the real send. A caller-supplied
      // channel remains valid even when a stale channel-list read omitted it.
      const effectiveChannel = resolveSendChannel(
        targetChannel,
        capturedChannelId,
        queryClient.getQueryData<Channel[]>(channelsQueryKey),
        channel,
      );

      if (
        !effectiveChannel ||
        !identity ||
        effectiveChannel.channelType === "forum"
      ) {
        return undefined;
      }

      const queryKey = channelMessagesKey(effectiveChannel.id);
      const windowKey = channelWindowKey(effectiveChannel.id);
      // The rendered timeline is projected from the channel-window cache. Cancel
      // both reads before snapshotting either cache so an older window response
      // cannot replace the optimistic row between onMutate and onSuccess.
      await Promise.all([
        queryClient.cancelQueries({ queryKey }),
        queryClient.cancelQueries({ queryKey: windowKey }),
      ]);

      const previousMessages =
        queryClient.getQueryData<RelayEvent[]>(queryKey) ?? [];
      const previousWindow =
        queryClient.getQueryData<ChannelWindowStore>(windowKey);
      const optimisticMessage = createOptimisticMessage(
        effectiveChannel.id,
        content.trim(),
        identity,
        previousMessages,
        mentionPubkeys ?? [],
        parentEventId ?? null,
        mediaTags ?? [],
        sentFromThreadRootId ?? null,
        sentFromThreadRootExcerpt ?? null,
        threadHeadId ?? null,
      );

      const nextWindow = mergeLiveChannelWindowEvent(
        previousWindow ?? emptyChannelWindowStore(),
        optimisticMessage,
      );
      queryClient.setQueryData(windowKey, nextWindow);
      projectChannelWindowMessages(queryClient, effectiveChannel.id);

      return {
        optimisticId: optimisticMessage.id,
        previousMessages,
        previousWindow,
        channelId: effectiveChannel.id,
        queryKey,
      };
    },
    onError: (error, _variables, context) => {
      if (_variables.expectedScope) return;
      // A community timeout surfaces here as the relay's `OK false` reason.
      // Record it so the composer can show the timeout chip and block further
      // sends until it expires; other errors fall through to the caller.
      recordTimeoutFromRejection(error?.message);
      if (!context) {
        return;
      }

      queryClient.setQueryData(context.queryKey, context.previousMessages);
      queryClient.setQueryData(
        channelWindowKey(context.channelId),
        context.previousWindow,
      );
    },
    onSuccess: (message, _variables, context) => {
      if (_variables.expectedScope) {
        // CommunityQueryProvider keys this captured client by relay, signer and
        // signer epoch. Late ACKs never mutate the replacement client/global timeout.
        const targetId = _variables.targetChannel?.id ?? _variables.channelId;
        if (targetId) {
          void queryClient.invalidateQueries({
            queryKey: channelMessagesKey(targetId),
            refetchType: "none",
          });
          void queryClient.invalidateQueries({
            queryKey: channelWindowKey(targetId),
            refetchType: "none",
          });
        }
        return;
      }
      // An accepted send proves the write-block is lifted; clear any recorded
      // timeout so the chip and disable state fall away immediately.
      clearTimeoutState();
      if (!context) {
        return;
      }

      const windowKey = channelWindowKey(context.channelId);
      const current =
        queryClient.getQueryData<ChannelWindowStore>(windowKey) ??
        emptyChannelWindowStore();
      const withoutPending: ChannelWindowStore = {
        ...current,
        liveOverlay: current.liveOverlay.filter(
          (event) => event.id !== context.optimisticId,
        ),
      };
      const next = mergeLiveChannelWindowEvent(withoutPending, {
        ...message,
        localKey: context.optimisticId,
      });
      queryClient.setQueryData(windowKey, next);
      projectChannelWindowMessages(queryClient, context.channelId);
    },
  });
  // Composer admission owns the short commit lock. A committed outbox send
  // must not hold every editor/takeover UI until the relay comes back online.
  return {
    ...mutation,
    isPending: mutation.isPending && !mutation.variables?.outbox,
  };
}

export function useToggleReactionMutation() {
  const queryClient = useQueryClient();
  return useMutation<
    void,
    Error,
    {
      eventId: string;
      emoji: string;
      remove: boolean;
    }
  >({
    mutationFn: async ({ eventId, emoji, remove }) => {
      if (remove) {
        await removeReaction(eventId, emoji);
        return;
      }

      // Custom-emoji reaction: emoji is `:shortcode:`. Resolve its image URL
      // from the cached community palette so the kind:7 carries the NIP-30
      // `["emoji", shortcode, url]` tag. Unicode reactions resolve to no URL.
      const emojiUrl = reactionEmojiUrl(
        emoji,
        queryClient.getQueryData<CustomEmoji[]>(customEmojiQueryKey),
      );
      await addReaction(eventId, emoji, emojiUrl);
    },
  });
}

export function useDeleteMessageMutation(channel: Channel | null) {
  const queryClient = useQueryClient();

  return useMutation<void, Error, { eventId: string }>({
    mutationFn: async ({ eventId }) => {
      if (!channel) {
        throw new Error("No channel selected.");
      }
      await deleteMessage(channel.id, eventId);
    },
    onSuccess: (_data, { eventId }) => {
      if (!channel) return;
      queryClient.setQueryData<RelayEvent[]>(
        channelMessagesKey(channel.id),
        (current = []) => current.filter((message) => message.id !== eventId),
      );
    },
    onError: (error) => {
      toast.error(`Failed to delete message: ${error.message}`);
    },
  });
}

export function useEditMessageMutation(channel: Channel | null) {
  const queryClient = useQueryClient();

  return useMutation<
    void,
    Error,
    {
      eventId: string;
      content: string;
      mediaTags?: string[][];
      // Pubkeys of mentions *newly added* by this edit, diffed at the composer.
      // Only these receive a `p` tag so a typo-fix edit re-wakes nobody.
      mentionPubkeys?: string[];
    }
  >({
    mutationFn: async ({ eventId, content, mediaTags, mentionPubkeys }) => {
      if (!channel) {
        throw new Error("No channel selected.");
      }

      // `mediaTags` arrives as the merged outgoing set (imeta + NIP-30 emoji).
      // Split so each rides its own validated Tauri arg — emoji tags must NOT
      // go through the imeta-only `mediaTags` channel (the Rust `imeta_tags`
      // guard rejects any non-imeta prefix), mirroring the send path.
      const {
        mediaTags: imetaTags,
        emojiTags,
        mentionTags,
      } = splitOutgoingTags(mediaTags);

      await editMessage(
        channel.id,
        eventId,
        content,
        imetaTags,
        emojiTags,
        mentionPubkeys,
        false,
        mentionTags,
      );
    },
    onSuccess: (_data, { eventId, content, mediaTags, mentionPubkeys }) => {
      if (!channel) {
        return;
      }

      // Apply-on-success cache update: reflect the edit's new content and
      // imeta tag set immediately, so the local cache matches what the
      // receiver overlay (formatTimelineMessages) will produce when the
      // edit event arrives back from the relay. (Not a true optimistic
      // update — runs in onSuccess, not onMutate. Worth bearing the cost
      // only because the edit event round-trip can lag perceptibly.)
      const applyEdit = (message: RelayEvent): RelayEvent => {
        if (message.id !== eventId) return message;
        const editTags = [
          ...(mediaTags ?? []),
          ...(mentionPubkeys ?? []).map((pubkey) => ["p", pubkey]),
          ["buzz:mention-snapshot"],
        ];
        const nextTags =
          mediaTags !== undefined || editTags.length > 0
            ? applyEditTagOverlay(message.tags, editTags)
            : message.tags;
        return {
          ...message,
          content,
          tags: nextTags,
          localEditedContent: true,
        };
      };

      // The WINDOW STORE is the source of truth: every live merge
      // re-flattens it over `channelMessagesKey`, so patching only the
      // flattened array gets reverted by the next live event (see
      // mapChannelWindowEvents). Update the store first, then keep the
      // flattened cache in step for immediate paint.
      queryClient.setQueryData<ChannelWindowStore>(
        channelWindowKey(channel.id),
        (current) =>
          current ? mapChannelWindowEvents(current, applyEdit) : current,
      );
      queryClient.setQueryData<RelayEvent[]>(
        channelMessagesKey(channel.id),
        (current = []) => current.map(applyEdit),
      );
    },
  });
}
