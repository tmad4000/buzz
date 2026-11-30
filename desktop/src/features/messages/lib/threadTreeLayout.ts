/** Deepest indent in a wide focus panel, and in inline and side-panel threads. */
export const THREAD_FOCUS_LEVEL_CAP = 3;
export const THREAD_NARROW_LEVEL_CAP = 2;

const THREAD_REPLY_AVATAR_SIZE_REM = 2.25; // Tailwind size-9
export const THREAD_REPLY_ROW_MARGIN_INLINE_REM = 0.25; // Tailwind mx-1
const THREAD_REPLY_ROW_CONTENT_INSET_REM = 0.5; // Tailwind px-2
const THREAD_REPLY_ROW_CONTENT_GAP_REM = 0.625; // Tailwind gap-2.5
const THREAD_REPLY_ROW_PADDING_TOP_REM = 0.25; // Tailwind py-1
const THREAD_REPLY_DEPTH_STEP_REM = 2.25; // Tailwind spacing-9
const THREAD_REPLY_AVATAR_RADIUS_REM = THREAD_REPLY_AVATAR_SIZE_REM / 2;
const THREAD_REPLY_AVATAR_LINE_GAP_REM = 0.25; // Tailwind spacing-1

export const THREAD_REPLY_BODY_OFFSET_REM =
  THREAD_REPLY_ROW_MARGIN_INLINE_REM +
  THREAD_REPLY_ROW_CONTENT_INSET_REM +
  THREAD_REPLY_AVATAR_SIZE_REM +
  THREAD_REPLY_ROW_CONTENT_GAP_REM;
export const THREAD_REPLY_ROOT_INDENT_REM = THREAD_REPLY_DEPTH_STEP_REM;
export const THREAD_REPLY_NESTED_INDENT_REM = THREAD_REPLY_ROOT_INDENT_REM;
export const THREAD_REPLY_LINE_WIDTH_REM = 0.09375;

const THREAD_REPLY_AVATAR_CENTER_OFFSET_REM =
  THREAD_REPLY_ROW_MARGIN_INLINE_REM +
  THREAD_REPLY_ROW_CONTENT_INSET_REM +
  THREAD_REPLY_AVATAR_SIZE_REM / 2;
const THREAD_REPLY_AVATAR_CENTER_Y_REM =
  THREAD_REPLY_ROW_PADDING_TOP_REM + THREAD_REPLY_AVATAR_SIZE_REM / 2;

export function threadReplyLength(valueRem: number) {
  if (valueRem === 0) return "0";
  return `${Number(valueRem.toFixed(5))}rem`;
}

function clampVisibleDepth(depth: number) {
  return Math.min(Math.max(depth, 0), THREAD_FOCUS_LEVEL_CAP);
}

function getThreadReplyVisualDepth(depth: number) {
  return clampVisibleDepth(Math.max(0, depth - 1));
}

function getThreadReplyIndentForVisibleDepthRem(visibleDepth: number) {
  return visibleDepth > 0
    ? THREAD_REPLY_ROOT_INDENT_REM +
        (visibleDepth - 1) * THREAD_REPLY_NESTED_INDENT_REM
    : 0;
}

export function getThreadReplyIndentRem(depth: number) {
  return getThreadReplyIndentForVisibleDepthRem(
    getThreadReplyVisualDepth(depth),
  );
}

export function getThreadReplyAvatarCenterRem(depth: number) {
  return getThreadReplyIndentRem(depth) + THREAD_REPLY_AVATAR_CENTER_OFFSET_REM;
}

function getThreadReplyAvatarCenterForVisibleDepthRem(visibleDepth: number) {
  return (
    getThreadReplyIndentForVisibleDepthRem(visibleDepth) +
    THREAD_REPLY_AVATAR_CENTER_OFFSET_REM
  );
}

export function getThreadReplyAvatarCenterYRem() {
  return THREAD_REPLY_AVATAR_CENTER_Y_REM;
}

export function getThreadReplyDescendantRailStartYRem() {
  return (
    THREAD_REPLY_AVATAR_CENTER_Y_REM +
    THREAD_REPLY_AVATAR_RADIUS_REM +
    THREAD_REPLY_AVATAR_LINE_GAP_REM
  );
}

export function getThreadReplyConnectorLayout(depth: number) {
  const visibleDepth = getThreadReplyVisualDepth(depth);
  if (visibleDepth === 0) {
    return null;
  }

  const parentOffsetRem = getThreadReplyAvatarCenterForVisibleDepthRem(
    visibleDepth - 1,
  );
  const childOffsetRem =
    getThreadReplyAvatarCenterForVisibleDepthRem(visibleDepth);
  const childEdgeOffsetRem =
    childOffsetRem -
    THREAD_REPLY_AVATAR_RADIUS_REM -
    THREAD_REPLY_AVATAR_LINE_GAP_REM;

  return {
    childOffsetRem,
    heightRem: THREAD_REPLY_AVATAR_CENTER_Y_REM,
    parentOffsetRem,
    widthRem: Math.max(0, childEdgeOffsetRem - parentOffsetRem),
  };
}

export type ForkReply = {
  id: string;
  parentId?: string | null;
  createdAt: number;
};

export type ThreadForkPlacement = {
  /** Indent steps, 0 for the thread's base column. */
  level: number;
  /** The level was reduced to the cap, so indent alone does not place it. */
  clamped: boolean;
  /** The row is inside the indented block of its own parent. */
  inParentBlock: boolean;
  /** A later conversation under the same forking message starts here. */
  startsConversation: boolean;
};

/**
 * Where every reply in a thread sits. A reply shares its parent's level; replies
 * are one step deeper only when their parent has two or more replies that
 * themselves have replies. Replies to the head are level 0: the head never
 * counts as a fork. Replies whose ancestry is not loaded stay in the base
 * column. Depends only on parent references, never on what is expanded.
 *
 * By design a message becomes a fork when a second of its replies gets its own
 * reply, so that late reply moves the earlier conversation under the message
 * one step right (the same rule as the phone port). Rows are never re-parented.
 */
export function threadForkLayout(
  replies: Iterable<ForkReply>,
  headId: string | null,
  cap: number,
): Map<string, ThreadForkPlacement> {
  const placements = new Map<string, ThreadForkPlacement>();
  const children = new Map<string, ForkReply[]>();
  const all: ForkReply[] = [];
  for (const reply of replies) {
    if (reply.id === headId) continue;
    all.push(reply);
    if (!reply.parentId) continue;
    const siblings = children.get(reply.parentId);
    if (siblings) siblings.push(reply);
    else children.set(reply.parentId, [reply]);
  }
  for (const siblings of children.values())
    siblings.sort(
      (a, b) =>
        a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const placeBelow = (start: string) => {
    const queue = [{ id: start, level: 0 }];
    for (let i = 0; i < queue.length; i++) {
      const { id, level } = queue[i];
      const kids = children.get(id) ?? [];
      const forks =
        id !== headId && kids.filter((kid) => children.has(kid.id)).length >= 2;
      const next = forks ? level + 1 : level;
      for (const [index, kid] of kids.entries()) {
        if (placements.has(kid.id)) continue;
        placements.set(kid.id, {
          level: Math.min(next, cap),
          clamped: next > cap,
          inParentBlock: forks && next <= cap,
          startsConversation: forks && next <= cap && index > 0,
        });
        queue.push({ id: kid.id, level: next });
      }
    }
  };
  if (headId) placeBelow(headId);
  // An unloaded parent, or a malformed cycle, leaves a reply in the base column.
  const loaded = new Set(all.map(({ id }) => id));
  const orphansFirst = [
    ...all.filter(({ parentId }) => !parentId || !loaded.has(parentId)),
    ...all,
  ];
  for (const reply of orphansFirst) {
    if (placements.has(reply.id)) continue;
    placements.set(reply.id, {
      level: 0,
      clamped: false,
      inParentBlock: false,
      startsConversation: false,
    });
    placeBelow(reply.id);
  }
  return placements;
}
