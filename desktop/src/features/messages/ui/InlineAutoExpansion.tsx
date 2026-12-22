import { loadActiveCommunityId } from "@/features/communities/communityStorage";
import * as React from "react";
import type { ThreadDisplayPolicy } from "../lib/threadDisplayPolicy";
import { useThreadDisplayPolicy } from "./useThreadDisplayPolicy";
/**
 * Agent answers already in the channel when the visit began that open
 * automatically, per visit (bead buzz-lanes-j6z; review
 * REVIEW-122-J6Z-SONNET F1-F3): it stops a flood of history answers on entry.
 * Agent answers that arrive during the visit, and short human Q&A answers
 * (as in 12.1), are not capped.
 */
const HISTORY_AGENT_ANSWER_CAP = 3;
/**
 * lastAt is the agent's own (client-signed) timestamp and the visit start is
 * this machine's clock: an answer up to this much older than the visit start
 * still counts as live, so a slow agent clock cannot turn a new answer into
 * capped history (review REVIEW-122-J6Z-SONNET r2 S3).
 */
const LIVE_ANSWER_CLOCK_SLACK_S = 120;
type Candidate = {
  id: string;
  ready: boolean;
  kind: "answer" | "compact" | "expanded" | null;
  lastAt: number;
  answerId?: string;
  /** The answer is a finished agent reply (j6z), not short human Q&A. */
  agent?: boolean;
  /**
   * The root loads no thread data (not a Smart candidate), so it will never
   * be classified: it must not hold back the history decision (r2 R1).
   */
  idle?: boolean;
};
type ContextValue = {
  policy: ThreadDisplayPolicy;
  scope: string;
  opened: ReadonlySet<string>;
  answerTargets: ReadonlyMap<string, string>;
  register: (candidate: Candidate) => void;
  remove: (id: string) => void;
};
const Context = React.createContext<ContextValue | null>(null);
/** Ephemeral channel-entry state survives root virtualization, never writes preferences. */
export function InlineAutoExpansionProvider({
  scope,
  currentPubkey,
  children,
}: {
  scope: string;
  currentPubkey?: string;
  children: React.ReactNode;
}) {
  const policy = useThreadDisplayPolicy(currentPubkey, scope);
  const community = React.useMemo(loadActiveCommunityId, []);
  const dataScope = React.useMemo(
    () => JSON.stringify([community, currentPubkey ?? null, scope]),
    [community, currentPubkey, scope],
  );
  const [registry, setRegistry] = React.useState<Map<string, Candidate>>(
    () => new Map(),
  );
  const [opened, setOpened] = React.useState<Set<string>>(() => new Set());
  const [answerTargets, setAnswerTargets] = React.useState<Map<string, string>>(
    () => new Map(),
  );
  const compactGrants = React.useRef(new Set<string>());
  // Bead buzz-lanes-j6z: history agent answers granted this visit, decided
  // once (newest first, when every registered root is classified or idle),
  // and when the visit began.
  const answerGrants = React.useRef(new Set<string>());
  const historyDecided = React.useRef(false);
  const [visitStartedAt] = React.useState(() => Date.now() / 1000);
  const register = React.useCallback(
    (candidate: Candidate) =>
      setRegistry((previous) => {
        const old = previous.get(candidate.id);
        if (
          old &&
          old.ready === candidate.ready &&
          old.kind === candidate.kind &&
          old.lastAt === candidate.lastAt &&
          old.answerId === candidate.answerId &&
          old.agent === candidate.agent &&
          old.idle === candidate.idle
        )
          return previous;
        const next = new Map(previous);
        next.set(candidate.id, candidate);
        return next;
      }),
    [],
  );
  const remove = React.useCallback(
    (id: string) =>
      setRegistry((previous) => {
        if (!previous.has(id)) return previous;
        const next = new Map(previous);
        next.delete(id);
        return next;
      }),
    [],
  );
  React.useEffect(() => {
    const candidates = [...registry.values()];
    const live = (c: Candidate) =>
      c.lastAt >= visitStartedAt - LIVE_ANSWER_CLOCK_SLACK_S;
    const next = new Set([...opened, ...compactGrants.current]);
    for (const candidate of candidates) {
      if (!candidate.ready) continue;
      if (candidate.kind === "expanded") next.add(candidate.id);
      // Short human Q&A opens as soon as it is classified, as in 12.1; an
      // agent answer that arrived during this visit always opens.
      if (candidate.kind === "answer" && (!candidate.agent || live(candidate)))
        next.add(candidate.id);
    }
    // Agent answers already there when the visit began: the newest few,
    // decided ONCE, when every registered root is classified (so readiness
    // order cannot pick) or idle (never classified: not a candidate). No
    // backfill afterwards: collapsing or re-expanding a granted thread, or one
    // that stops being an answer, never opens another (r2 S1/S2), so at most
    // HISTORY_AGENT_ANSWER_CAP history agent answers open per visit.
    // At least one root must be a real candidate (not idle): plain roots with
    // no replies register idle and ready, and alone they would lock the
    // decision in before any candidate (or its late summary) arrived (r3 S4).
    if (
      !historyDecided.current &&
      candidates.some((c) => !c.idle) &&
      candidates.every((c) => c.ready || c.idle)
    ) {
      historyDecided.current = true;
      const history = candidates
        .filter((c) => c.ready && c.kind === "answer" && c.agent && !live(c))
        .sort((a, b) => b.lastAt - a.lastAt || a.id.localeCompare(b.id))
        .slice(0, HISTORY_AGENT_ANSWER_CAP);
      for (const candidate of history) answerGrants.current.add(candidate.id);
    }
    for (const id of answerGrants.current) next.add(id);
    const nextTargets = new Map(answerTargets);
    for (const candidate of candidates)
      if (
        candidate.ready &&
        candidate.kind === "answer" &&
        candidate.answerId &&
        next.has(candidate.id) &&
        !nextTargets.has(candidate.id)
      )
        nextTargets.set(candidate.id, candidate.answerId);
    if (nextTargets.size !== answerTargets.size) setAnswerTargets(nextTargets);
    if ([...registry.values()].every((c) => c.ready)) {
      const compact = [...registry.values()]
        .filter((c) => c.kind === "compact")
        .sort((a, b) => b.lastAt - a.lastAt || a.id.localeCompare(b.id));
      for (const candidate of compact) {
        if (next.has(candidate.id)) continue;
        if (compactGrants.current.size >= 3) break;
        compactGrants.current.add(candidate.id);
        next.add(candidate.id);
      }
    }
    if (next.size !== opened.size) setOpened(next);
  }, [registry, opened, answerTargets, visitStartedAt]);
  const value = React.useMemo(
    () => ({
      policy,
      scope: dataScope,
      opened,
      answerTargets,
      register,
      remove,
    }),
    [policy, dataScope, opened, answerTargets, register, remove],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useInlineAutoExpansion() {
  const value = React.useContext(Context);
  if (!value)
    throw new Error("Inline threads require a channel expansion scope");
  return value;
}
