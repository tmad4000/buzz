import type { RelayEvent } from "@/shared/api/types";
import { KIND_DELETION, KIND_REACTION } from "@/shared/constants/kinds";

/**
 * Thread status V1 (buzz-thread-status contract, CONTRACT.md §1–§3).
 *
 * A status change is an append-only kind 7 on the thread root tagged
 * `["buzz:thread-status","1",state]` and `["buzz:prev-status", id|"none"]`.
 * Trust is the RAW signer: a current channel member, an agent owned by one,
 * or the configured bridge key. Latest accepted wins (tie: lowest id); two
 * accepted events naming the same prev conflict ("changed concurrently").
 * A same-signer kind 5 naming the exact id retracts. Pure: no fetch, store or
 * read-state writes; status never marks anything read.
 */
export const THREAD_STATUS_TAG = "buzz:thread-status";
export const THREAD_STATUS_PREV_TAG = "buzz:prev-status";
export const THREAD_STATUS_TURN_TAG = "buzz:turn";
export const THREAD_STATUS_REASON_TAG = "buzz:status-reason";
export const THREAD_STATUS_SOURCE_TAG = "buzz:status-source";
export const THREAD_STATUS_EVIDENCE_TAG = "buzz:status-evidence";
export const THREAD_STATUS_AGENT_TAG = "buzz:status-agent";
const MAX_AGENT_CHARS = 64;
const VERSION = "1";
const HEX64 = /^[0-9a-f]{64}$/;
export const THREAD_STATUS_MAX_TURN = 16;
export const THREAD_STATUS_MAX_REASON = 200;

export const THREAD_STATUS_STATES = [
  "open",
  "in-progress",
  "done",
  "closed",
  "none",
] as const;
export type ThreadStatusState = (typeof THREAD_STATUS_STATES)[number];
const STATES = new Set<string>(THREAD_STATUS_STATES);
const SOURCES = new Set(["user", "root", "listener", "watchdog"]);

export type ThreadStatusEntry = {
  id: string;
  pubkey: string;
  createdAt: number;
  status: ThreadStatusState;
  /** Previous effective id the writer saw, or "none". */
  prev: string;
  turn: string[];
  reason: string | null;
  source: string | null;
  evidence: string | null;
  /** Display-only agent id/title (never trust). */
  agent: string | null;
  /** This event shares its prev with another history event. */
  conflict: boolean;
  /** Deleted by its signer to reuse a glyph; never effective (CONTRACT §3 step 3). */
  superseded: boolean;
};

export type ThreadStatusView = {
  status: ThreadStatusState;
  turn: string[];
  /** Effective event's display-only agent when open/in-progress. */
  agent: string | null;
  conflict: boolean;
  effectiveEventId: string | null;
  /** Accepted and superseded events, oldest first. */
  history: ThreadStatusEntry[];
};

export type ThreadStatusTrust = {
  /** Current channel member pubkeys (lowercase hex). Absent fails closed. */
  members: { has(pubkey: string): boolean } | null;
  /** Relay-admitted ownership: agent pubkey → owner pubkey. */
  ownerOf: (agentPubkey: string) => string | null | undefined;
  /** Configured bridge identities; never display data. */
  bridgeSigners: readonly string[];
};

export const EMPTY_THREAD_STATUS: ThreadStatusView = Object.freeze({
  status: "none",
  turn: [],
  agent: null,
  conflict: false,
  effectiveEventId: null,
  history: [],
}) as ThreadStatusView;

const tagsNamed = (event: Pick<RelayEvent, "tags">, name: string) =>
  event.tags.filter((tag) => Array.isArray(tag) && tag[0] === name);

/**
 * Any kind 7 that claims to be a thread status, valid or not. Such events are
 * never reaction pills, counts or who-reacted entries (CONTRACT §5).
 */
export function isThreadStatusEvent(event: Pick<RelayEvent, "kind" | "tags">) {
  return (
    event.kind === KIND_REACTION &&
    tagsNamed(event, THREAD_STATUS_TAG).length > 0
  );
}

/** The `e` target of a status-shaped event, for grouping by root. */
export function threadStatusTargetId(event: Pick<RelayEvent, "tags">) {
  const targets = tagsNamed(event, "e");
  return targets.length === 1 ? (targets[0][1] ?? null) : null;
}

type ParsedStatus = Omit<ThreadStatusEntry, "conflict" | "superseded">;

/** CONTRACT §1.1. Returns null for any invalid event (never partially repaired). */
export function parseThreadStatusEvent(
  event: RelayEvent,
  rootId: string,
  channelId: string,
): ParsedStatus | null {
  if (event.kind !== KIND_REACTION || !HEX64.test(event.id)) return null;
  if (!HEX64.test(event.pubkey) || !Number.isInteger(event.created_at))
    return null;
  const targets = tagsNamed(event, "e");
  if (targets.length !== 1 || targets[0][1] !== rootId) return null;
  const channels = tagsNamed(event, "h");
  if (channels.length !== 1 || channels[0][1] !== channelId) return null;
  const status = tagsNamed(event, THREAD_STATUS_TAG);
  if (
    status.length !== 1 ||
    status[0][1] !== VERSION ||
    !STATES.has(status[0][2] ?? "")
  )
    return null;
  const prevTags = tagsNamed(event, THREAD_STATUS_PREV_TAG);
  if (prevTags.length !== 1) return null;
  const prev = prevTags[0][1] ?? "";
  if (prev !== "none" && (!HEX64.test(prev) || prev === event.id)) return null;
  if (tagsNamed(event, "buzz:label").length > 0) return null;
  const turnTags = tagsNamed(event, THREAD_STATUS_TURN_TAG);
  if (turnTags.length > THREAD_STATUS_MAX_TURN) return null;
  const turn: string[] = [];
  for (const tag of turnTags) {
    const value = tag[1] ?? "";
    if (!HEX64.test(value)) return null;
    if (!turn.includes(value)) turn.push(value);
  }
  const optional = (name: string, ok: (value: string) => boolean) => {
    const found = tagsNamed(event, name);
    if (found.length > 1) return undefined;
    if (found.length === 0) return null;
    const value = found[0][1];
    return typeof value === "string" && ok(value) ? value : undefined;
  };
  const reason = optional(
    THREAD_STATUS_REASON_TAG,
    (value) =>
      [...value].length <= THREAD_STATUS_MAX_REASON && !/[\r\n]/.test(value),
  );
  const source = optional(THREAD_STATUS_SOURCE_TAG, (value) =>
    SOURCES.has(value),
  );
  const evidence = optional(THREAD_STATUS_EVIDENCE_TAG, (value) =>
    HEX64.test(value),
  );
  if (reason === undefined || source === undefined || evidence === undefined)
    return null;
  // Display-only: malformed or repeated is dropped, never invalidating.
  const agentTags = tagsNamed(event, THREAD_STATUS_AGENT_TAG);
  const rawAgent = agentTags.length === 1 ? agentTags[0][1] : null;
  const agent =
    typeof rawAgent === "string" &&
    rawAgent.trim() !== "" &&
    [...rawAgent].length <= MAX_AGENT_CHARS &&
    !/[\r\n]/.test(rawAgent)
      ? rawAgent
      : null;
  return {
    id: event.id,
    pubkey: event.pubkey,
    createdAt: event.created_at,
    status: status[0][2] as ThreadStatusState,
    prev,
    turn,
    reason,
    source,
    evidence,
    agent,
  };
}

/** CONTRACT §2: trust by the RAW pubkey only. */
export function isThreadStatusSignerTrusted(
  pubkey: string,
  trust: ThreadStatusTrust,
) {
  if (!trust.members) return false;
  if (trust.members.has(pubkey)) return true;
  if (trust.bridgeSigners.some((key) => key.toLowerCase() === pubkey))
    return true;
  const owner = trust.ownerOf(pubkey)?.toLowerCase();
  return Boolean(owner && trust.members.has(owner));
}

const byTimeThenId = (a: ParsedStatus, b: ParsedStatus) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** CONTRACT §3 for one root. `events` may hold anything; only relevant ones count. */
export function projectThreadStatus(
  rootId: string,
  channelId: string,
  events: readonly RelayEvent[],
  trust: ThreadStatusTrust,
): ThreadStatusView {
  const seen = new Set<string>();
  const candidates: ParsedStatus[] = [];
  const retracted = new Set<string>();
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    if (event.kind === KIND_DELETION) {
      for (const tag of tagsNamed(event, "e"))
        retracted.add(`${event.pubkey}:${tag[1]}`);
      continue;
    }
    if (!isThreadStatusEvent(event)) continue;
    const parsed = parseThreadStatusEvent(event, rootId, channelId);
    if (parsed && isThreadStatusSignerTrusted(parsed.pubkey, trust))
      candidates.push(parsed);
  }
  const isDeleted = (entry: ParsedStatus) =>
    retracted.has(`${entry.pubkey}:${entry.id}`);
  const byId = new Map(candidates.map((entry) => [entry.id, entry]));
  const chainReaches = (from: ParsedStatus, targetId: string) => {
    const visited = new Set<string>();
    let cursor = from.prev;
    while (cursor !== "none" && !visited.has(cursor)) {
      if (cursor === targetId) return true;
      visited.add(cursor);
      const next = byId.get(cursor);
      if (!next) return false;
      cursor = next.prev;
    }
    return false;
  };
  const isSuperseded = (entry: ParsedStatus) =>
    candidates.some(
      (other) =>
        other.id !== entry.id &&
        other.pubkey === entry.pubkey &&
        (other.createdAt > entry.createdAt || chainReaches(other, entry.id)),
    );
  const accepted: ParsedStatus[] = [];
  const kept: (ParsedStatus & { superseded: boolean })[] = [];
  for (const entry of candidates) {
    if (!isDeleted(entry)) {
      accepted.push(entry);
      kept.push({ ...entry, superseded: false });
    } else if (isSuperseded(entry)) {
      kept.push({ ...entry, superseded: true });
    }
  }
  if (accepted.length === 0 && kept.length === 0) return EMPTY_THREAD_STATUS;
  kept.sort(byTimeThenId);
  const conflicts = (
    a: ParsedStatus & { superseded: boolean },
    b: ParsedStatus & { superseded: boolean },
  ) =>
    a.id !== b.id &&
    a.prev === b.prev &&
    !(a.pubkey === b.pubkey && (a.superseded || b.superseded));
  const history: ThreadStatusEntry[] = kept.map((entry) => ({
    ...entry,
    turn: [...entry.turn],
    conflict: kept.some((other) => conflicts(entry, other)),
  }));
  if (accepted.length === 0) return { ...EMPTY_THREAD_STATUS, history };
  accepted.sort(byTimeThenId);
  const newest = accepted[accepted.length - 1].createdAt;
  const effectiveId = (
    accepted.find((entry) => entry.createdAt === newest) ??
    accepted[accepted.length - 1]
  ).id;
  const effective =
    history.find((entry) => entry.id === effectiveId) ??
    history[history.length - 1];
  const active =
    effective.status === "open" || effective.status === "in-progress";
  return {
    status: effective.status,
    turn: active ? [...effective.turn] : [],
    agent: active ? effective.agent : null,
    conflict: effective.conflict,
    effectiveEventId: effective.id,
    history,
  };
}

/**
 * Project every root in `roots` (root id → channel id) from one event list.
 * Roots with no accepted status are omitted.
 */
export function projectThreadStatuses(
  events: readonly RelayEvent[],
  roots: ReadonlyMap<string, string>,
  trust: ThreadStatusTrust,
): Map<string, ThreadStatusView> {
  const relevant = new Map<string, RelayEvent[]>();
  const statusIds = new Map<string, string>();
  for (const event of events) {
    if (!isThreadStatusEvent(event)) continue;
    const rootId = threadStatusTargetId(event);
    if (!rootId || !roots.has(rootId)) continue;
    statusIds.set(event.id, rootId);
    const list = relevant.get(rootId) ?? [];
    list.push(event);
    relevant.set(rootId, list);
  }
  if (relevant.size === 0) return new Map();
  for (const event of events) {
    if (event.kind !== KIND_DELETION) continue;
    const rootIds = new Set(
      tagsNamed(event, "e")
        .map((tag) => statusIds.get(tag[1] ?? ""))
        .filter((rootId): rootId is string => Boolean(rootId)),
    );
    for (const rootId of rootIds) relevant.get(rootId)?.push(event);
  }
  const result = new Map<string, ThreadStatusView>();
  for (const [rootId, list] of relevant) {
    const channelId = roots.get(rootId);
    if (!channelId) continue;
    const view = projectThreadStatus(rootId, channelId, list, trust);
    if (view.effectiveEventId) result.set(rootId, view);
  }
  return result;
}

/**
 * CONTRACT §1.2 content glyph (display fallback for older clients only).
 * Deliberately distinct from the bridge's message reactions (❓⏳✅👍👀) so a
 * status never shares the relay dedup key with one (glyph amendment).
 */
export const THREAD_STATUS_GLYPHS = {
  openWithTurn: "\u2754",
  open: "\u{1F535}",
  "in-progress": "\u231B",
  done: "\u2611\uFE0F",
  closed: "\u{1F6AB}",
  none: "\u25AB\uFE0F",
} as const;

export function threadStatusGlyph(state: ThreadStatusState, turnCount: number) {
  if (state === "open")
    return turnCount > 0
      ? THREAD_STATUS_GLYPHS.openWithTurn
      : THREAD_STATUS_GLYPHS.open;
  return THREAD_STATUS_GLYPHS[state];
}

export type ThreadStatusDraft = {
  rootId: string;
  channelId: string;
  state: ThreadStatusState;
  /** The writer's current effective id (CONTRACT §3.1), or null. */
  prevEventId: string | null;
  turn?: readonly string[];
  reason?: string | null;
};

/** Build the kind 7 content and tags for a status change (CONTRACT §1). */
export function buildThreadStatusEvent(draft: ThreadStatusDraft) {
  const turn = [
    ...new Set((draft.turn ?? []).map((key) => key.toLowerCase())),
  ].filter((key) => HEX64.test(key));
  if (turn.length > THREAD_STATUS_MAX_TURN)
    throw new Error(`At most ${THREAD_STATUS_MAX_TURN} people can be named.`);
  const reason = draft.reason
    ?.replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, THREAD_STATUS_MAX_REASON);
  const tags: string[][] = [
    ["e", draft.rootId],
    ["h", draft.channelId],
    [THREAD_STATUS_TAG, VERSION, draft.state],
    [THREAD_STATUS_PREV_TAG, draft.prevEventId ?? "none"],
    ...turn.map((key) => [THREAD_STATUS_TURN_TAG, key]),
    [THREAD_STATUS_SOURCE_TAG, "user"],
  ];
  if (reason) tags.push([THREAD_STATUS_REASON_TAG, reason]);
  return {
    kind: KIND_REACTION,
    content: threadStatusGlyph(draft.state, turn.length),
    tags,
  };
}

/**
 * The relay dedups reactions on (target, signer, content) while active, so a
 * signer cannot post the same glyph twice on one root. Before publishing,
 * the producer removes its OWN accepted status events that carry that glyph
 * (captain decision "supersede-by-delete", 2026-12-11). Glyphs are recomputed
 * from state + turn (CONTRACT §1.2), which is what this client writes.
 */
export function ownSameGlyphStatusIds(
  history: readonly ThreadStatusEntry[],
  signerPubkey: string,
  glyph: string,
): string[] {
  const signer = signerPubkey.toLowerCase();
  return history
    .filter(
      (entry) =>
        entry.pubkey === signer &&
        !entry.superseded &&
        threadStatusGlyph(entry.status, entry.turn.length) === glyph,
    )
    .map((entry) => entry.id);
}

/** Open = counts as open work (CONTRACT/DESIGN §1). */
export function isOpenThreadStatus(state: ThreadStatusState) {
  return state === "open" || state === "in-progress";
}

/** Viewer-derived group for the Open list (DESIGN §3); never stored. */
export type OpenThreadGroup = "needs-you" | "waiting" | "in-progress";

export function openThreadGroup(
  view: Pick<ThreadStatusView, "status" | "turn">,
  viewerPubkey: string | undefined,
): OpenThreadGroup | null {
  if (view.status === "in-progress") return "in-progress";
  if (view.status !== "open") return null;
  const viewer = viewerPubkey?.toLowerCase();
  return viewer && view.turn.includes(viewer) ? "needs-you" : "waiting";
}

export const THREAD_STATUS_LABELS: Record<ThreadStatusState, string> = {
  open: "Open",
  "in-progress": "In progress",
  done: "Done",
  closed: "Closed",
  none: "No status",
};

/** Single-key shortcuts on a focused thread root (DESIGN §3). */
export const THREAD_STATUS_HOTKEYS: Record<string, ThreadStatusState> = {
  o: "open",
  p: "in-progress",
  d: "done",
  x: "closed",
};

/**
 * The writer's view including its own just-published status event that the
 * projection has not echoed yet, so the next change chains from it (§3.1)
 * instead of reusing a stale prev. Returns `current` once it has caught up.
 */
export function withOwnPublishedStatus(
  current: ThreadStatusView | undefined,
  published: RelayEvent | null,
  rootId: string,
  channelId: string,
): ThreadStatusView | undefined {
  if (!published) return current;
  if (current?.history.some((entry) => entry.id === published.id))
    return current;
  const parsed = parseThreadStatusEvent(published, rootId, channelId);
  if (!parsed) return current;
  const active = parsed.status === "open" || parsed.status === "in-progress";
  return {
    status: parsed.status,
    turn: active ? [...parsed.turn] : [],
    agent: active ? parsed.agent : null,
    conflict: false,
    effectiveEventId: parsed.id,
    history: [
      ...(current?.history ?? []),
      { ...parsed, conflict: false, superseded: false },
    ],
  };
}

/** Cheap render equality: same effective event, conflict and history. */
export function threadStatusViewsEqual(
  a: ThreadStatusView | undefined,
  b: ThreadStatusView | undefined,
) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.effectiveEventId === b.effectiveEventId &&
    a.conflict === b.conflict &&
    a.history.length === b.history.length &&
    a.history.every((entry, index) => entry.id === b.history[index].id)
  );
}
