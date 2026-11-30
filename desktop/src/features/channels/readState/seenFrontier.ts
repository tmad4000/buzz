type SeenCandidate = {
  id: string;
  createdAt: number;
};

/**
 * How far the top-level read position may move given what was displayed.
 *
 * The position is one timestamp, so it may only cross a contiguous run of
 * displayed messages starting at the current position: jumping to the newest
 * message must not acknowledge the unread ones in between. Positions have
 * one-second resolution, so a second advances only once every message in it was
 * displayed. Returns null when nothing can move.
 *
 * @param messages Others' top-level messages currently loaded.
 * @param reachesPosition Whether loaded history provably meets the current
 *   position, i.e. no unread message can hide in an unloaded page.
 */
export function advanceSeenFrontier(
  messages: readonly SeenCandidate[],
  position: number | null,
  seen: ReadonlySet<string>,
  reachesPosition: boolean,
): number | null {
  if (!reachesPosition) return null;
  const pending = messages
    .filter((message) => position === null || message.createdAt > position)
    .sort((a, b) => a.createdAt - b.createdAt);
  let blockedAt: number | null = null;
  let next: number | null = null;
  for (const message of pending) {
    if (!seen.has(message.id)) {
      blockedAt = message.createdAt;
      break;
    }
    next = message.createdAt;
  }
  if (next === null) return null;
  if (blockedAt === null || next < blockedAt) return next;
  // An undisplayed message shares this second; stop at the previous one.
  let previous: number | null = null;
  for (const message of pending) {
    if (message.createdAt >= blockedAt) break;
    previous = message.createdAt;
  }
  return previous;
}
