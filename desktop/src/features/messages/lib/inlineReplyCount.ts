/** A thread reply total; `exact: false` means at least `count`. */
export type ReplyTotal = { count: number; exact: boolean };

const replies = (count: number) => (count === 1 ? "reply" : "replies");

/**
 * The whole-thread total for an inline thread. The relay/root summary
 * (descendant count, which counts down on delete) is authoritative while it
 * covers everything loaded. Otherwise the loaded count is used: exact once the
 * last page is in, a lower bound while pages remain.
 */
export function inlineReplyTotal(
  summaryCount: number,
  loadedCount: number,
  morePages: boolean,
): ReplyTotal {
  if (summaryCount >= loadedCount && summaryCount > 0)
    return { count: summaryCount, exact: true };
  // A pending page holds at least one more reply: never "0+".
  return { count: Math.max(loadedCount, morePages ? 1 : 0), exact: !morePages };
}

/** Replies not shown in the preview; a lower bound when the total is. */
export function hiddenReplies(
  total: ReplyTotal,
  shown: number,
  morePages: boolean,
): ReplyTotal {
  const count = Math.max(0, total.count - shown);
  // A stale total can't explain a known further page: never claim zero.
  if (count === 0 && morePages) return { count: 1, exact: false };
  return { count, exact: total.exact };
}

const amount = ({ count, exact }: ReplyTotal) =>
  exact ? `${count}` : `${count}+`;

export function hiddenRepliesLabel(hidden: ReplyTotal) {
  return `${amount(hidden)} more ${replies(hidden.exact ? hidden.count : 2)}`;
}

export function showAllRepliesLabel(total: ReplyTotal) {
  return `Show all ${amount(total)} ${replies(total.exact ? total.count : 2)}`;
}

export function loadingRepliesLabel(loaded: number, total: ReplyTotal) {
  return `Loading ${loaded} of ${amount(total)}…`;
}

/** Collapsed nested branch: its local count is exact only once complete. */
export function branchRepliesLabel(count: number, complete: boolean) {
  return `${amount({ count, exact: complete })} ${replies(complete ? count : 2)}`;
}
