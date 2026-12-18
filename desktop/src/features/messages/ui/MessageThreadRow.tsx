import type * as React from "react";

import { threadParentQuote } from "@/features/messages/lib/threadParentQuote";
import type { TimelineMessage } from "@/features/messages/types";
import { ThreadParentQuoteChip } from "./ThreadParentQuoteChip";
import { MessageRow } from "./MessageRow";
import { SplitPartRows } from "./SplitPartRows";

type MessageThreadRowProps = Omit<
  React.ComponentProps<typeof MessageRow>,
  "layoutVariant"
> & {
  inThreadPanel?: boolean;
  /** False where the layout already says what this row answers. */
  showParentQuote?: boolean;
  parentMessages?: ReadonlyMap<string, TimelineMessage>;
  onJumpToThreadMessage?: (rootId: string, messageId: string) => void;
  /** Accepted split parts 2..N, rendered right after this row in order. */
  splitParts?: readonly TimelineMessage[];
};

/** The canonical message-row presentation used inside channel threads. */
export function MessageThreadRow({
  inThreadPanel,
  showParentQuote = true,
  parentMessages,
  onJumpToThreadMessage,
  splitParts,
  ...props
}: MessageThreadRowProps) {
  const quote =
    showParentQuote && parentMessages && props.channelId
      ? threadParentQuote(props.message, parentMessages, props.channelId)
      : null;
  // A floating rail can extend above the row and cover its parent quote (or
  // the clickable "reply to earlier message" stub).
  const hasPanelJump = inThreadPanel && onJumpToThreadMessage && quote;

  return (
    <>
      {quote && props.channelId ? (
        <ThreadParentQuoteChip
          key="parent-quote"
          channelId={props.channelId}
          quote={quote}
          inThreadPanel={inThreadPanel}
          onJumpToThreadMessage={onJumpToThreadMessage}
        />
      ) : null}
      <MessageRow
        key="message"
        {...props}
        layoutVariant="thread-reply"
        actionBarPlacement={hasPanelJump ? "inside" : props.actionBarPlacement}
      />
      <SplitPartRows
        key="split-parts"
        parts={splitParts}
        actionBarPlacement={props.actionBarPlacement}
        channelId={props.channelId}
        currentPubkey={props.currentPubkey}
        hideAgentAccessBadge={props.hideAgentAccessBadge}
        layoutVariant="thread-reply"
        onDelete={props.onDelete}
        onEdit={props.onEdit}
        onReply={props.onReply}
        onToggleReaction={props.onToggleReaction}
        profiles={props.profiles}
        showDepthGuides={false}
      />
    </>
  );
}
