import { maxReadAt } from "./readStateFormat";

/**
 * Deliberate channel read state.
 *
 * Builds up to ideaflow.11 advance the bare `<channelId>` marker whenever a
 * channel is opened, so that key cannot distinguish "I read this" from "I
 * clicked on it". Deliberate reads therefore live under their own keys inside
 * the same encrypted NIP-RS blob. Older builds treat them as opaque contexts:
 * they relay them unchanged and can never advance them by opening a channel.
 *
 * - `cread:<channelId>` whole channel: top-level messages and replies.
 * - `ctop:<channelId>` top-level messages only. Replying in a channel and the
 *   opt-in "when I've seen it" mode use it, so neither can acknowledge a reply
 *   the reader has not seen.
 */
const CHANNEL_READ_PREFIX = "cread:";
const CHANNEL_TOP_PREFIX = "ctop:";

/** Adopted marker for a channel with no earlier read evidence. */
export const NEVER_READ = 1;

type ReadMarker = (contextId: string) => number | null;

export function channelReadKey(channelId: string): string {
  return `${CHANNEL_READ_PREFIX}${channelId}`;
}

export function channelTopReadKey(channelId: string): string {
  return `${CHANNEL_TOP_PREFIX}${channelId}`;
}

/** Every other context family is namespaced; a channel is a bare identifier. */
export function isChannelContext(contextId: string): boolean {
  return !contextId.includes(":");
}

/** The channel whose read position depends on this context, if any. */
export function channelOfFrontierKey(contextId: string): string | null {
  for (const prefix of [CHANNEL_READ_PREFIX, CHANNEL_TOP_PREFIX]) {
    if (contextId.startsWith(prefix)) return contextId.slice(prefix.length);
  }
  return null;
}

export function isWholeChannelReadKey(contextId: string): boolean {
  return contextId.startsWith(CHANNEL_READ_PREFIX);
}

/**
 * Position covering everything in the channel. Until a channel is adopted the
 * legacy marker is the only evidence; afterwards it is ignored, because an
 * older device may keep advancing it just by opening the channel.
 */
export function resolveChannelReadAt(
  channelId: string,
  own: ReadMarker,
): number | null {
  const readAt = own(channelReadKey(channelId)) ?? own(channelId);
  return readAt !== null && readAt > NEVER_READ ? readAt : null;
}

/** Position covering top-level messages only. */
export function resolveChannelTopReadAt(
  channelId: string,
  own: ReadMarker,
): number | null {
  return maxReadAt(
    resolveChannelReadAt(channelId, own),
    own(channelTopReadKey(channelId)),
  );
}
