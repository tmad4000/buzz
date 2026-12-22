import {
  KIND_STREAM_MESSAGE,
  KIND_STREAM_MESSAGE_V2,
} from "@/shared/constants/kinds";
import type { TimelineMessage } from "@/features/messages/types";
import { setLocalStorageItemWithRecovery } from "@/shared/lib/localStorageQuota";
export type ThreadDisplayMode = "collapsed" | "smart" | "expanded";
export type ThreadDisplayPolicy = {
  channels: ThreadDisplayMode;
  replies: ThreadDisplayMode;
};
const failedPolicies = new Map<string, ThreadDisplayPolicy>();
export const THREAD_DISPLAY_MODES = ["collapsed", "smart", "expanded"] as const;
export function threadDisplayKey(community: string | null, identity?: string) {
  return `buzz-thread-display.v1:${JSON.stringify([community, identity ?? null])}`;
}
export function loadThreadDisplayPolicy(key: string): ThreadDisplayPolicy {
  const failed = failedPolicies.get(key);
  if (failed) return failed;
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "null");
    const valid = (mode: unknown): mode is ThreadDisplayMode =>
      THREAD_DISPLAY_MODES.includes(mode as ThreadDisplayMode);
    return {
      channels: valid(value?.channels) ? value.channels : "smart",
      replies: valid(value?.replies) ? value.replies : "smart",
    };
  } catch {
    return { channels: "smart", replies: "smart" };
  }
}
export function saveThreadDisplayPolicy(
  key: string,
  policy: ThreadDisplayPolicy,
) {
  const persisted = setLocalStorageItemWithRecovery(
    key,
    JSON.stringify(policy),
  );
  if (persisted) failedPolicies.delete(key);
  else failedPolicies.set(key, { ...policy });
  return persisted;
}
const authoredLines = (text: string) =>
  text.split(/\r\n|[\n\r\u2028\u2029]/u).length;

/** Bound authored lines and Unicode characters, never visual wrapping. */
export function isShortThreadReply(message: TimelineMessage) {
  return (
    (message.kind === undefined ||
      message.kind === KIND_STREAM_MESSAGE ||
      message.kind === KIND_STREAM_MESSAGE_V2) &&
    !message.pending &&
    message.body.trim().length > 0 &&
    Array.from(message.body).length <= 600 &&
    authoredLines(message.body) <= 8 &&
    !/```|~~~|!\[|<(?:[a-z!/])/i.test(message.body) &&
    !message.tags?.some((tag) =>
      ["imeta", "media", "attachment"].includes(tag[0]),
    )
  );
}
/**
 * Bead buzz-lanes-j6z (root 2026-12-18): a finished agent reply is an answer
 * at any length, code and media included. Jacob: long or code-heavy AI
 * replies stayed collapsed because answers had to pass isShortThreadReply.
 */
export function isFinishedAgentReply(message: TimelineMessage) {
  return (
    message.isAgent === true &&
    (message.kind === undefined ||
      message.kind === KIND_STREAM_MESSAGE ||
      message.kind === KIND_STREAM_MESSAGE_V2) &&
    !message.pending &&
    message.body.trim().length > 0
  );
}
/**
 * The most replies a thread may have for its newest-reply agent hint to load
 * it: get_thread_replies pages forward (oldest first, 20 a page), so only a
 * thread that fits one page has its newest reply in the first load. Longer
 * threads are not fetched for this hint (review REVIEW-122-J6Z-SONNET F6).
 */
export const SMART_AGENT_THREAD_MAX_REPLIES = 20;
/**
 * Whether Smart loads a collapsed thread's replies to classify it: 1-4
 * replies (12.1), or up to one page whose newest replier is an agent (j6z;
 * summary participants run oldest to newest replier). Only a hint: the
 * decision still checks the loaded replies.
 */
export function isSmartThreadCandidate(summary: {
  replyCount: number;
  participants: readonly { isAgent?: boolean }[];
}) {
  return (
    summary.replyCount >= 1 &&
    (summary.replyCount <= 4 ||
      (summary.replyCount <= SMART_AGENT_THREAD_MAX_REPLIES &&
        summary.participants.at(-1)?.isAgent === true))
  );
}
export type SmartThreadDecision = {
  kind: "answer" | "compact";
  answerId?: string;
  /** The answer is a finished agent reply (j6z), not short human Q&A. */
  agent?: boolean;
} | null;
/** P0/P2 only. Unknown bodies never imply a compact conversation. */
export function smartThreadDecision(
  root: TimelineMessage,
  replies: TimelineMessage[],
  total: number | null,
  identity?: string,
  now = Date.now() / 1000,
  lastReplyAt: number | null = null,
): SmartThreadDecision {
  if (total === null || !Number.isInteger(total) || total < 1) return null;
  const ordered = [
    ...new Map(
      replies.filter((m) => m.id !== root.id).map((m) => [m.id, m]),
    ).values(),
  ].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  if (ordered.length > total) return null;
  const byId = new Map([root, ...ordered].map((m) => [m.id, m]));
  // j6z: a thread whose newest reply is a finished agent reply opens on that
  // reply, whatever the thread's size, once it is known to be the newest
  // (every reply loaded, or it is as new as the summary's last reply).
  const newest = ordered.at(-1);
  if (
    newest &&
    isFinishedAgentReply(newest) &&
    byId.has(newest.parentId ?? "") &&
    (ordered.length === total ||
      (lastReplyAt !== null && newest.createdAt >= lastReplyAt))
  )
    return { kind: "answer", answerId: newest.id, agent: true };
  if (total > 4) return null;
  const question = /[?？؟]/u.test(root.body);
  const answer = ordered.find(
    (reply) =>
      (question && reply.parentId === root.id && isShortThreadReply(reply)) ||
      (isFinishedAgentReply(reply) &&
        identity !== undefined &&
        byId.get(reply.parentId ?? "")?.pubkey === identity),
  );
  if (answer)
    return isFinishedAgentReply(answer)
      ? { kind: "answer", answerId: answer.id, agent: true }
      : { kind: "answer", answerId: answer.id };
  if (ordered.length !== total || !ordered.every(isShortThreadReply))
    return null;
  const characters = ordered.reduce((n, m) => n + Array.from(m.body).length, 0);
  const lines = ordered.reduce((n, m) => n + authoredLines(m.body), 0);
  const latest = Math.max(...ordered.map((m) => m.createdAt));
  return characters <= 1200 && lines <= 16 && Math.max(0, now - latest) <= 86400
    ? { kind: "compact" }
    : null;
}
/** Treat all existing v1 values as remembered choices, without guessing provenance. */
export function initialBranchChoice(
  saved: ReadonlyMap<string, boolean>,
  id: string,
  mode: ThreadDisplayMode,
  descendants: number,
  unreadPath: boolean,
) {
  if (saved.has(id)) return saved.get(id) === true;
  return (
    mode === "expanded" ||
    (mode === "smart" && (descendants <= 4 || unreadPath))
  );
}
