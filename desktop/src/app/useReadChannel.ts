import * as React from "react";
import {
  type ReplyReadMode,
  replyReadModeKey,
} from "@/features/channels/readState/replyReadState";
import { useReplyReadMode } from "@/features/channels/readState/useReplyReadMode";
import type { FeedItemState } from "@/features/home/useFeedItemState";
import { isThreadReply } from "@/features/messages/lib/threading";
import type { FeedItem } from "@/shared/api/types";

/**
 * Inbox overrides for top-level rows are consumed by deliberately reading the
 * channel. Thread-reply overrides remain until their thread is read.
 */
export function getTopLevelInboxUnreadOverrideIds(
  items: FeedItem[],
  channelId: string,
): string[] {
  return items.flatMap((item) =>
    item.channelId === channelId && !isThreadReply(item.tags) ? [item.id] : [],
  );
}

/** Deliberate whole-channel read, shared by every Mark read control. */
export function useReadChannel({
  locallyUnreadFeedItems,
  markChannelRead,
  scope,
  undoUnread,
}: {
  locallyUnreadFeedItems: FeedItem[];
  markChannelRead: (
    channelId: string,
    readAt: string | null | undefined,
  ) => void;
  scope: Parameters<typeof replyReadModeKey>[0];
  undoUnread: FeedItemState["undoUnread"];
}): {
  readChannel: (channelId: string, readAt: string | null | undefined) => void;
  readMode: ReplyReadMode;
} {
  const { mode } = useReplyReadMode(replyReadModeKey(scope));
  const readChannel = React.useCallback(
    (channelId: string, readAt: string | null | undefined) => {
      for (const id of getTopLevelInboxUnreadOverrideIds(
        locallyUnreadFeedItems,
        channelId,
      ))
        undoUnread(id);
      markChannelRead(channelId, readAt);
    },
    [locallyUnreadFeedItems, markChannelRead, undoUnread],
  );
  return { readChannel, readMode: mode };
}
