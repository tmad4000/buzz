import { getThreadReference } from "./threading";
import type { TimelineMessage } from "../types";
import type { ThreadForkPlacement } from "./threadTreeLayout";

/** Native parent preview. Existing nested-only callers keep their default.
 * The supplied index must belong to the current pane/community/identity/channel.
 * This helper never fetches or admits messages, and edits are not reply ancestry.
 */
export function threadParentQuote(
  message: TimelineMessage,
  messages: ReadonlyMap<string, TimelineMessage>,
  channelId: string,
  includeRoot = false,
) {
  const tags = message.tags ?? [];
  if (message.kind === 40003) return null;
  const replies = tags.filter((tag) => tag[0] === "e" && tag[3] === "reply");
  const roots = tags.filter((tag) => tag[0] === "e" && tag[3] === "root");
  if (
    replies.length !== 1 ||
    roots.length > 1 ||
    !replies[0][1] ||
    (roots.length === 1 && !roots[0][1])
  )
    return null;
  const { parentId, rootId } = getThreadReference(tags);
  if (
    !parentId ||
    !rootId ||
    (!includeRoot && parentId === rootId) ||
    parentId === message.id
  ) {
    return null;
  }
  // Never let a reference rendered in one channel navigate into another scope.
  const channels = tags.filter((tag) => tag[0] === "h");
  if (channels.length !== 1 || channels[0]?.[1] !== channelId) {
    return null;
  }
  const candidate = messages.get(parentId);
  const parentChannels = candidate?.tags?.filter((tag) => tag[0] === "h") ?? [];
  const parent =
    candidate?.id === parentId &&
    parentChannels.length === 1 &&
    parentChannels[0][1] === channelId
      ? candidate
      : undefined;
  const firstLine = parent?.body.split(/\r?\n/, 1)[0]?.trim();
  return {
    parentId,
    rootId,
    parentLoaded: parent !== undefined,
    parentAuthor: parent?.author?.trim() || undefined,
    excerpt:
      firstLine ||
      (parent ? "Message without text" : "reply to earlier message"),
  };
}

/**
 * Whether the layout alone fails to say what a row answers. `aboveId` is the row
 * rendered directly above, or null when something else is. `placement` is
 * undefined in a flat list, where only position can say it.
 */
export function needsParentQuote(
  message: Pick<TimelineMessage, "parentId">,
  headId: string | null,
  aboveId: string | null,
  placement: ThreadForkPlacement | undefined,
): boolean {
  const { parentId } = message;
  if (!parentId || parentId === headId || parentId === aboveId) return false;
  return !placement || placement.clamped || !placement.inParentBlock;
}

/** Resolve a user-visible explicit reply against the caller's admitted scope. */
export function explicitReplyQuote(
  message: TimelineMessage,
  messages: ReadonlyMap<string, TimelineMessage>,
  channelId: string,
) {
  return threadParentQuote(message, messages, channelId, true);
}

export type ExplicitReplyQuote = NonNullable<
  ReturnType<typeof explicitReplyQuote>
>;
