import type { RelayEvent } from "@/shared/api/types";
import { mergeMessages } from "./messageMerge";
import { sortMessages } from "./messageQueryKeys";
import type { TimelineMessage } from "../types";
import {
  normalizeInlineReplyMessage,
  type MainTimelineEntry,
} from "./threadPanel";
import { buildSplitGroups } from "./splitGroups";

/**
 * Flatten presentation only: retain signed reply references and original
 * timestamps. Accepted split parts ride with their original, never by time.
 */
export function buildFlatTimelineEntries(
  messages: readonly TimelineMessage[],
): MainTimelineEntry[] {
  const split = buildSplitGroups(messages);
  return messages
    .filter((message) => !split.partIds.has(message.id))
    .sort(
      (a, b) =>
        a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map((message) => {
      const parts = split.byOriginalId.get(message.id)?.parts;
      return {
        message: { ...message, depth: 0 },
        summary: null,
        ...(parts
          ? {
              splitParts: parts.map((part) =>
                normalizeInlineReplyMessage(part, 0),
              ),
            }
          : {}),
      };
    });
}

/** Batch settled history once; retain the existing optimistic-send reconciliation. */
export function mergeTimelineReplyEvents(
  channel: RelayEvent[],
  replies: RelayEvent[],
): RelayEvent[] {
  return channel.some((event) => event.pending) ||
    replies.some((event) => event.pending)
    ? replies.reduce(mergeMessages, channel)
    : sortMessages([...channel, ...replies]);
}
