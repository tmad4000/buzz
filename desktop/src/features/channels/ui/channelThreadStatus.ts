import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import {
  isOpenThreadStatus,
  isThreadStatusEvent,
  openThreadGroup,
  type OpenThreadGroup,
  threadStatusTargetId,
} from "@/features/messages/lib/threadStatus";
import type { TimelineMessage } from "@/features/messages/types";
import { relayClient } from "@/shared/api/relayClient";
import type { RelayEvent } from "@/shared/api/types";
import {
  CHANNEL_TIMELINE_CONTENT_KINDS,
  KIND_DELETION,
  KIND_REACTION,
} from "@/shared/constants/kinds";

export type ChannelThreadTab = "messages" | "open" | "done";

/**
 * Status events per channel come from one capped `kinds:[7], #h` query. The
 * relay answers `#h` on kind 7 with EVERY reaction in the channel (channel id
 * is derived from the target), so this is a bounded window filtered here;
 * live status events arrive through the channel subscription.
 */
export const THREAD_STATUS_FETCH_LIMIT = 1000;
const ID_CHUNK = 200;

// Per-channel tab selection, shared by the header tabs and the pane.
const tabByChannel = new Map<string, ChannelThreadTab>();
const countsByChannel = new Map<string, ChannelThreadCounts>();
const listeners = new Set<() => void>();
let version = 0;
const notify = () => {
  version++;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function setChannelThreadTab(channelId: string, tab: ChannelThreadTab) {
  if ((tabByChannel.get(channelId) ?? "messages") === tab) return;
  tabByChannel.set(channelId, tab);
  notify();
}

export function useChannelThreadTab(channelId: string | null | undefined) {
  React.useSyncExternalStore(subscribe, () => version);
  return (channelId && tabByChannel.get(channelId)) || "messages";
}

export type ChannelThreadCounts = {
  open: number;
  needsYou: number;
  done: number;
};

export function useChannelThreadCounts(channelId: string | null | undefined) {
  React.useSyncExternalStore(subscribe, () => version);
  return channelId ? countsByChannel.get(channelId) : undefined;
}

function publishCounts(channelId: string, counts: ChannelThreadCounts) {
  const previous = countsByChannel.get(channelId);
  if (
    previous?.open === counts.open &&
    previous.needsYou === counts.needsYou &&
    previous.done === counts.done
  )
    return;
  countsByChannel.set(channelId, counts);
  notify();
}

async function fetchChannelStatusEvents(channelId: string) {
  const reactions = await relayClient.fetchEvents({
    kinds: [KIND_REACTION],
    "#h": [channelId],
    limit: THREAD_STATUS_FETCH_LIMIT,
  });
  const statusEvents = reactions.filter(isThreadStatusEvent);
  const statusIds = statusEvents.map((event) => event.id);
  const rootIds = [
    ...new Set(
      statusEvents
        .map(threadStatusTargetId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const chunks = (ids: string[]) =>
    Array.from({ length: Math.ceil(ids.length / ID_CHUNK) }, (_, index) =>
      ids.slice(index * ID_CHUNK, (index + 1) * ID_CHUNK),
    );
  const [roots, deletions] = await Promise.all([
    Promise.all(
      chunks(rootIds).map((ids) =>
        relayClient.fetchEvents({
          ids,
          kinds: [...CHANNEL_TIMELINE_CONTENT_KINDS],
          limit: ids.length,
        }),
      ),
    ),
    Promise.all(
      chunks(statusIds).map((ids) =>
        relayClient.fetchEvents({
          kinds: [KIND_DELETION],
          "#e": ids,
          limit: THREAD_STATUS_FETCH_LIMIT,
        }),
      ),
    ),
  ]);
  return [...roots.flat(), ...statusEvents, ...deletions.flat()];
}

export type OpenThreadRow = {
  message: TimelineMessage;
  group: OpenThreadGroup;
  since: number;
};

export type ChannelThreadStatusData = {
  open: OpenThreadRow[];
  done: TimelineMessage[];
  loading: boolean;
  error: boolean;
  retry: () => void;
};

const GROUP_ORDER: Record<OpenThreadGroup, number> = {
  "needs-you": 0,
  waiting: 1,
  "in-progress": 2,
};

const statusSince = (message: TimelineMessage) => {
  const view = message.threadStatus;
  return (
    view?.history.find((entry) => entry.id === view.effectiveEventId)
      ?.createdAt ?? 0
  );
};

/**
 * Open and Done lists for one channel, client-side over the timeline's events
 * plus the capped status fetch. Pure reads: nothing here marks anything read.
 */
export function useChannelThreadStatusData({
  channelId,
  enabled,
  currentPubkey,
  events,
  project,
}: {
  channelId: string | null | undefined;
  enabled: boolean;
  currentPubkey: string | undefined;
  /** The channel timeline's raw events (live status events arrive here). */
  events: readonly RelayEvent[];
  /** The timeline's own formatter, so trust/profiles/members match exactly. */
  project: (events: RelayEvent[]) => TimelineMessage[];
}): ChannelThreadStatusData {
  const query = useQuery({
    queryKey: ["thread-status-events", channelId],
    queryFn: () => fetchChannelStatusEvents(channelId as string),
    enabled: enabled && Boolean(channelId),
    staleTime: 60_000,
  });

  const messages = React.useMemo(() => {
    const fetched = query.data ?? [];
    const statusRootIds = new Set<string>();
    for (const event of [...fetched, ...events]) {
      if (!isThreadStatusEvent(event)) continue;
      const rootId = threadStatusTargetId(event);
      if (rootId) statusRootIds.add(rootId);
    }
    if (statusRootIds.size === 0) return [];
    const byId = new Map<string, RelayEvent>();
    for (const event of [...fetched, ...events]) {
      if (
        statusRootIds.has(event.id) ||
        isThreadStatusEvent(event) ||
        event.kind === KIND_DELETION
      )
        byId.set(event.id, event);
    }
    return project([...byId.values()]).filter(
      (message) => !message.parentId && message.threadStatus,
    );
  }, [events, project, query.data]);

  const data = React.useMemo(() => {
    const open: OpenThreadRow[] = [];
    const done: TimelineMessage[] = [];
    for (const message of messages) {
      const view = message.threadStatus;
      if (!view) continue;
      const group = openThreadGroup(view, currentPubkey);
      if (group && isOpenThreadStatus(view.status)) {
        open.push({ message, group, since: statusSince(message) });
      } else if (view.status === "done" || view.status === "closed") {
        done.push(message);
      }
    }
    open.sort(
      (a, b) =>
        GROUP_ORDER[a.group] - GROUP_ORDER[b.group] ||
        a.since - b.since ||
        a.message.id.localeCompare(b.message.id),
    );
    done.sort((a, b) => statusSince(b) - statusSince(a));
    return { open, done };
  }, [currentPubkey, messages]);

  React.useEffect(() => {
    if (!channelId) return;
    publishCounts(channelId, {
      open: data.open.length,
      needsYou: data.open.filter((row) => row.group === "needs-you").length,
      done: data.done.length,
    });
  }, [channelId, data]);

  const { refetch } = query;
  return {
    ...data,
    loading: query.isPending && query.fetchStatus !== "idle",
    error: query.isError,
    retry: React.useCallback(() => void refetch(), [refetch]),
  };
}
