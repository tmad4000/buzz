/**
 * Split-in-place grouping (wire contract `buzz-split` v1).
 *
 * An agent edits its original message into part 1, then posts parts 2..N as
 * replies whose parent is the original, each tagged
 * `["buzz-split", "v1", <original id>, "<i>", "<N>"]`. Clients render the
 * accepted parts contiguously right after the original, ordered by `i`, no
 * matter their timestamps.
 *
 * Bridge wire as built (DESIGN-EDIT-SPLIT.md, "Wire as built by the bridge"):
 * part 1 is the original's latest 40003 edit and carries no split tag, so
 * groups are found via the parts. Parts share one created_at second, so order
 * is by i only. A part is accepted only when the original is loaded, the
 * part's e "reply" parent is that original, 2 <= i <= N, and the part's signer
 * equals the original's effective author. Anything else stays an ordinary
 * reply. Pure (no React) so every surface shares one decision.
 */
import type { TimelineMessage } from "../types";
import { getThreadReference, isBroadcastReply } from "./threading";

export const SPLIT_TAG = "buzz-split";
export const SPLIT_TAG_VERSION = "v1";
/** Upper bound on N; a larger claim is not a split we render as one. */
export const MAX_SPLIT_PARTS = 64;

const EVENT_ID_RE = /^[0-9a-f]{64}$/;
const POSITIVE_INT_RE = /^[1-9][0-9]*$/;

export type SplitTag = { originalId: string; index: number; total: number };

/** The rendered position of an accepted part inside its group. */
export type SplitPartInfo = {
  originalId: string;
  index: number;
  total: number;
  /** True when at least one part of this group has not arrived. */
  incomplete: boolean;
};

export type SplitGroup = {
  originalId: string;
  total: number;
  /** Accepted parts, ordered by index, annotated with `split`. */
  parts: TimelineMessage[];
  /** Indexes 2..N that have not arrived (or were deleted). */
  missing: number[];
};

export type SplitGroups = {
  byOriginalId: ReadonlyMap<string, SplitGroup>;
  /** Ids of every accepted part (never includes an original). */
  partIds: ReadonlySet<string>;
};

export const EMPTY_SPLIT_GROUPS: SplitGroups = {
  byOriginalId: new Map(),
  partIds: new Set(),
};

/** Parse the first well-formed `buzz-split` v1 tag, or null. */
export function parseSplitTag(
  tags: readonly string[][] | undefined,
): SplitTag | null {
  const tag = tags?.find((candidate) => candidate[0] === SPLIT_TAG);
  if (!tag || tag[1] !== SPLIT_TAG_VERSION) return null;
  const [, , originalId, rawIndex, rawTotal] = tag;
  if (typeof originalId !== "string" || !EVENT_ID_RE.test(originalId)) {
    return null;
  }
  if (
    !POSITIVE_INT_RE.test(rawIndex ?? "") ||
    !POSITIVE_INT_RE.test(rawTotal ?? "")
  ) {
    return null;
  }
  const index = Number(rawIndex);
  const total = Number(rawTotal);
  if (index < 2 || index > total || total > MAX_SPLIT_PARTS) return null;
  return { originalId, index, total };
}

/** True when `tags` carry a well-formed split tag naming their direct parent. */
function isStructuralSplitPart(tags: readonly string[][]): boolean {
  const split = parseSplitTag(tags);
  if (!split) return false;
  const mutableTags = tags as string[][];
  if (isBroadcastReply(mutableTags)) return false;
  return getThreadReference(mutableTags).parentId === split.originalId;
}

type RawEvent = { pubkey: string; tags: string[][] };

/**
 * Raw-event form of the acceptance rule, for live paths that see a relay
 * event before it is formatted: a structural part whose original is known and
 * whose signer is the original's signer. (A relay-delegated original's
 * effective author cannot be resolved here, so that case fails open too.)
 * Unknown originals fail OPEN, so an unverifiable tag never silences a reply.
 */
export function isSignedSplitPart(
  event: RawEvent,
  findOriginal: (id: string) => RawEvent | undefined,
): boolean {
  const split = parseSplitTag(event.tags);
  if (!split || !isStructuralSplitPart(event.tags)) return false;
  const original = findOriginal(split.originalId);
  return Boolean(
    original &&
      sameKey(original.pubkey, event.pubkey) &&
      !original.tags.some((tag) => tag[0] === "actor") &&
      parseSplitTag(original.tags) === null,
  );
}

const sameKey = (left: string | undefined, right: string | undefined) =>
  Boolean(left && right && left.toLowerCase() === right.toLowerCase());

function acceptsPart(original: TimelineMessage, part: TimelineMessage) {
  return (
    part.parentId === original.id &&
    !isBroadcastReply(part.tags ?? []) &&
    // The part's signer must be the original's effective author.
    sameKey(part.signerPubkey, original.pubkey) &&
    // No chains: an original that is itself a split part is not a group head.
    parseSplitTag(original.tags) === null
  );
}

const annotated = new WeakMap<TimelineMessage, Map<string, TimelineMessage>>();
/** Stable-identity copy carrying `split`, so row memoization keeps hitting. */
function annotate(part: TimelineMessage, info: SplitPartInfo): TimelineMessage {
  const key = `${info.originalId}:${info.index}:${info.total}:${info.incomplete}`;
  let byKey = annotated.get(part);
  if (!byKey) {
    byKey = new Map();
    annotated.set(part, byKey);
  }
  let copy = byKey.get(key);
  if (!copy) {
    copy = { ...part, split: info };
    byKey.set(key, copy);
  }
  return copy;
}

const byCreatedThenId = (a: TimelineMessage, b: TimelineMessage) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Resolve every split group present in `messages`. Deleted events are already
 * absent from formatted timelines, so a deleted part simply leaves a gap.
 * The group's N comes from its lowest-index part; a part that disagrees on N,
 * or repeats an index already taken by an earlier part, stays a normal reply.
 */
export function buildSplitGroups(
  messages: readonly TimelineMessage[],
): SplitGroups {
  let candidates: Map<
    string,
    Array<{ part: TimelineMessage; tag: SplitTag }>
  > | null = null;
  let byId: Map<string, TimelineMessage> | null = null;
  for (const message of messages) {
    if (!message.parentId || message.pending) continue;
    const tag = parseSplitTag(message.tags);
    if (!tag || tag.originalId !== message.parentId) continue;
    byId ??= new Map(messages.map((candidate) => [candidate.id, candidate]));
    const original = byId.get(tag.originalId);
    if (!original || !acceptsPart(original, message)) continue;
    candidates ??= new Map();
    const list = candidates.get(original.id) ?? [];
    list.push({ part: message, tag });
    candidates.set(original.id, list);
  }
  if (!candidates) return EMPTY_SPLIT_GROUPS;

  const byOriginalId = new Map<string, SplitGroup>();
  const partIds = new Set<string>();
  for (const [originalId, list] of candidates) {
    list.sort(
      (a, b) => a.tag.index - b.tag.index || byCreatedThenId(a.part, b.part),
    );
    const total = list[0].tag.total;
    const chosen = new Map<number, TimelineMessage>();
    for (const { part, tag } of list) {
      if (tag.total !== total || chosen.has(tag.index)) continue;
      chosen.set(tag.index, part);
    }
    const missing: number[] = [];
    for (let index = 2; index <= total; index += 1) {
      if (!chosen.has(index)) missing.push(index);
    }
    const incomplete = missing.length > 0;
    const parts = [...chosen.entries()].map(([index, part]) => {
      partIds.add(part.id);
      return annotate(part, { originalId, index, total, incomplete });
    });
    byOriginalId.set(originalId, { originalId, total, parts, missing });
  }
  return { byOriginalId, partIds };
}

/** Messages with every accepted part removed (for reply/unread accounting). */
export function withoutSplitParts<T extends { id: string }>(
  messages: readonly T[],
  groups: SplitGroups,
): T[] {
  return groups.partIds.size === 0
    ? (messages as T[])
    : messages.filter((message) => !groups.partIds.has(message.id));
}

/** Accessible, muted position label shown when a group has gaps. */
export function splitPartLabel(info: SplitPartInfo): string {
  return `part ${info.index} of ${info.total}`;
}

/** The accepted parts of `originalId` in an index's groups, if any. */
export function splitPartsOf(
  index: { splitGroups: SplitGroups },
  originalId: string,
): readonly TimelineMessage[] | undefined {
  return index.splitGroups.byOriginalId.get(originalId)?.parts;
}
