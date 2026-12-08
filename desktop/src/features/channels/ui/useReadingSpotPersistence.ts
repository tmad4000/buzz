import * as React from "react";

import {
  loadCommunityReadingAnchor,
  type PersistedReadingAnchor,
  saveCommunityReadingAnchor,
} from "@/features/communities/communityNavigationStorage";
import {
  consumeSpotAnchor,
  getActiveSpotScope,
  getSpotAnchorVersion,
  isSpotAnchorArmed,
  isSpotAnchorPending,
  readingAnchorCandidates,
  subscribeSpotAnchor,
} from "@/features/communities/launchSpot";
import type { TimelineMessage } from "@/features/messages/types";
import type { MessageTimelineHandle } from "@/features/messages/ui/MessageTimeline";

const SAVE_DEBOUNCE_MS = 400;
/** How long a launch restore defends its anchor against non-reader scrolls. */
const RESTORE_GUARD_MS = 5_000;
const GUARD_POLL_MS = 200;
const REAPPLY_QUIET_MS = 400;
const MAX_REAPPLIES = 20;
/** Upper bound on waiting for the timeline's own first landing. */
const LANDING_WAIT_MS = 10_000;
const LANDING_POLL_MS = 100;
/** How long a nearest-by-time fallback waits for the history window. */
const NEAREST_FALLBACK_WAIT_MS = 4_000;
const READER_INPUT_EVENTS = [
  "wheel",
  "touchstart",
  "keydown",
  "pointerdown",
] as const;
/** Within this distance of the floor the reader follows the latest message. */
const FOLLOWING_LATEST_PX = 4;

export function isFollowingLatest(container: HTMLElement): boolean {
  return (
    container.scrollHeight - container.scrollTop - container.clientHeight <=
    FOLLOWING_LATEST_PX
  );
}

/**
 * Remembers the main timeline's reading anchor (message id + offset) for the
 * active account and restores it once after launch/switch. Only scrolls:
 * reading state is never touched (explicit-read rule).
 */
export function useReadingSpotPersistence({
  channelId,
  isLoading,
  messages,
  timeline,
}: {
  channelId: string | null;
  isLoading: boolean;
  messages: readonly TimelineMessage[];
  timeline: React.RefObject<MessageTimelineHandle | null>;
}) {
  const messagesRef = React.useRef(messages);
  messagesRef.current = messages;
  const restoringUntilRef = React.useRef(0);
  const endGuardRef = React.useRef<(() => void) | null>(null);
  // A saved anchor that could not be applied (not loaded, no handle) is kept
  // until the reader actually reads; the normal landing must not overwrite it.
  const keepSavedUntilReaderRef = React.useRef(false);
  // When the channel first became ready: the timeline can be ready on the
  // persisted startup head (newest few rows) before the history window
  // arrives, so a nearest-by-time fallback waits for it.
  const readySinceRef = React.useRef<{
    channelId: string;
    armedVersion: number;
    at: number;
  } | null>(null);
  const [fallbackTick, setFallbackTick] = React.useState(0);
  const ready = channelId !== null && !isLoading && messages.length > 0;
  const armedVersion = React.useSyncExternalStore(
    subscribeSpotAnchor,
    getSpotAnchorVersion,
  );

  // Restore once, for the channel the launch (or switch) landed on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: armedVersion re-checks a late arm; messages/fallbackTick re-check a pending fallback
  React.useEffect(() => {
    if (!ready || !channelId || !isSpotAnchorArmed(channelId)) return;
    const scope = getActiveSpotScope();
    if (!scope) return;
    const saved = loadCommunityReadingAnchor(
      scope.communityId,
      scope.pubkey,
      channelId,
    );
    // Each arm of each channel visit waits afresh (A -> B -> A included),
    // and only visible time counts: a hidden launch throttles the landing.
    if (
      readySinceRef.current?.channelId !== channelId ||
      readySinceRef.current.armedVersion !== armedVersion ||
      document.visibilityState === "hidden"
    ) {
      readySinceRef.current = { channelId, armedVersion, at: Date.now() };
    }
    if (saved) {
      const loadedIds = new Set(messagesRef.current.map((m) => m.id));
      const direct = [saved.id, ...saved.neighbors].some((candidate) =>
        loadedIds.has(candidate),
      );
      const waited = Date.now() - readySinceRef.current.at;
      // Neither the saved row nor a saved neighbour is loaded yet: this may
      // be only the startup head. Stay armed (saves stay blocked) and re-check
      // as history arrives; fall back to nearest-by-time only after the wait.
      if (!direct && waited < NEAREST_FALLBACK_WAIT_MS) {
        const timer = setTimeout(
          () => setFallbackTick((tick) => tick + 1),
          NEAREST_FALLBACK_WAIT_MS - waited,
        );
        return () => clearTimeout(timer);
      }
    }
    // The timeline lands at the bottom on its own first render once its
    // virtualizer mounts, which can be after `ready`. Restoring before that
    // landing gets overridden (bottom-follow re-armed), so wait for it.
    const landing = timeline.current;
    if (saved && landing && !landing.hasCompletedInitialLanding()) {
      if (Date.now() - readySinceRef.current.at < LANDING_WAIT_MS) {
        const timer = setTimeout(
          () => setFallbackTick((tick) => tick + 1),
          LANDING_POLL_MS,
        );
        return () => clearTimeout(timer);
      }
      // The landing never completed while visible: restoring now could still
      // be overridden later. Give up on the restore but keep the saved spot
      // (the normal landing must not overwrite it) until the reader reads.
      consumeSpotAnchor(channelId);
      keepSavedUntilReaderRef.current = true;
      return;
    }
    if (!consumeSpotAnchor(channelId)) return;
    const handle = timeline.current;
    if (!saved) return;
    if (!handle) {
      keepSavedUntilReaderRef.current = true;
      return;
    }
    const [id, ...neighbors] = readingAnchorCandidates(
      saved,
      messagesRef.current,
    );
    const loaded = new Set(messagesRef.current.map((message) => message.id));
    const target = [id, ...neighbors].find(
      (candidate) => candidate && loaded.has(candidate),
    );
    // Not loaded at all: keep the normal landing (never a pixel guess) and
    // the saved anchor for the next launch.
    if (!target) {
      keepSavedUntilReaderRef.current = true;
      return;
    }
    // A neighbour/nearest fallback lands at the viewport top.
    const offset = target === saved.id ? saved.offset : 0;
    /** Where the target row sits relative to its saved offset, if rendered. */
    const locate = () => {
      const container = handle.getReadingContainer();
      const row = container?.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(target)}"]`,
      );
      if (!container || !row) return null;
      // The reading container can be a non-scrolling ancestor of the
      // virtualized scroller: correct the row's real scrolling ancestor.
      const scroller = scrollingAncestor(row, container) ?? container;
      const delta =
        row.getBoundingClientRect().top -
        container.getBoundingClientRect().top -
        offset;
      return { delta, scroller };
    };
    handle.restoreToMessage(target, offset);
    let appliedAt = Date.now();
    let reapplies = 0;
    restoringUntilRef.current = Date.now() + RESTORE_GUARD_MS;
    // The virtualizer's index scroll works from estimated row sizes and its
    // shift compensation can overshoot once rows are measured; the timeline's
    // own resize settles can move the row too. Until the reader acts, poll:
    // correct from real layout when the row is rendered, else ask again.
    const poll = setInterval(() => {
      if (Date.now() - appliedAt < REAPPLY_QUIET_MS) return;
      const found = locate();
      const delta = found?.delta ?? null;
      if (delta !== null && Math.abs(delta) <= 2) return;
      if (++reapplies > MAX_REAPPLIES) {
        end();
        return;
      }
      if (found) {
        found.scroller.scrollTop += found.delta;
        appliedAt = Date.now() - REAPPLY_QUIET_MS + GUARD_POLL_MS;
        return;
      }
      handle.restoreToMessage(target, offset);
      appliedAt = Date.now();
    }, GUARD_POLL_MS);
    const guard = setTimeout(() => end(), RESTORE_GUARD_MS);
    const end = () => {
      clearInterval(poll);
      clearTimeout(guard);
      for (const type of READER_INPUT_EVENTS) {
        document.removeEventListener(type, onReaderInput, true);
      }
    };
    const onReaderInput = () => {
      // The reader owns the position from here; saves resume immediately.
      restoringUntilRef.current = 0;
      end();
    };
    for (const type of READER_INPUT_EVENTS) {
      document.addEventListener(type, onReaderInput, true);
    }
    // Owned by the channel visit, not this effect run: a later re-run (late
    // arm, loading flicker) must not cut the guard short.
    endGuardRef.current = end;
  }, [armedVersion, channelId, ready, timeline, messages, fallbackTick]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the guard ends when the channel visit ends
  React.useEffect(
    () => () => {
      endGuardRef.current?.();
      endGuardRef.current = null;
      keepSavedUntilReaderRef.current = false;
      readySinceRef.current = null;
    },
    [channelId],
  );

  // Persist on scroll (debounced) and when the window hides or unloads. The
  // timeline swaps its scroll container after mount (skeleton -> virtualized
  // list), so the live container is resolved on every event and save rather
  // than bound once.
  React.useEffect(() => {
    if (!ready || !channelId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const save = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const scope = getActiveSpotScope();
      const handle = timeline.current;
      const container = handle?.getReadingContainer();
      if (
        !scope ||
        !handle ||
        !container?.isConnected ||
        keepSavedUntilReaderRef.current ||
        isSpotAnchorPending(channelId) ||
        Date.now() < restoringUntilRef.current
      ) {
        return;
      }
      const anchor = captureAnchor(container, handle, messagesRef.current);
      if (anchor === undefined) return;
      saveCommunityReadingAnchor(
        scope.communityId,
        scope.pubkey,
        channelId,
        anchor,
      );
    };
    const schedule = (event: Event) => {
      if (event.target !== timeline.current?.getReadingContainer()) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, SAVE_DEBOUNCE_MS);
    };
    const flushIfHidden = () => {
      if (document.visibilityState === "hidden") save();
    };
    const onReaderInput = () => {
      keepSavedUntilReaderRef.current = false;
      // The reader acted while a restore still waited for history: they own
      // the position now, so drop the pending restore and let saves resume.
      if (isSpotAnchorArmed(channelId)) consumeSpotAnchor(channelId);
    };
    for (const type of READER_INPUT_EVENTS) {
      document.addEventListener(type, onReaderInput, true);
    }
    // Scroll does not bubble; the capture phase sees every element's scroll.
    document.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });
    window.addEventListener("pagehide", save);
    window.addEventListener("beforeunload", save);
    document.addEventListener("visibilitychange", flushIfHidden);
    return () => {
      // By cleanup the DOM may already show the next channel: drop a pending
      // save rather than record its rows under this channel id.
      if (timer) clearTimeout(timer);
      for (const type of READER_INPUT_EVENTS) {
        document.removeEventListener(type, onReaderInput, true);
      }
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("pagehide", save);
      window.removeEventListener("beforeunload", save);
      document.removeEventListener("visibilitychange", flushIfHidden);
    };
  }, [channelId, ready, timeline]);
}

/** `undefined` = nothing measurable; `null` = following latest. */
function captureAnchor(
  container: HTMLElement,
  handle: MessageTimelineHandle,
  messages: readonly TimelineMessage[],
): PersistedReadingAnchor | null | undefined {
  if (isFollowingLatest(container)) return null;
  const position = handle.captureReadingPosition();
  if (!position?.id) return undefined;
  const rootId = position.inlineRootId ?? position.id;
  const message = messages.find((candidate) => candidate.id === rootId);
  return {
    id: rootId,
    offset: position.offset,
    createdAt: message?.createdAt ?? null,
    neighbors: position.neighbors,
  };
}

/** Nearest ancestor of `node` (up to and including `limit`) that scrolls vertically. */
function scrollingAncestor(
  node: HTMLElement,
  limit: HTMLElement,
): HTMLElement | null {
  for (
    let element = node.parentElement;
    element;
    element = element.parentElement
  ) {
    const overflowY = getComputedStyle(element).overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      element.scrollHeight > element.clientHeight
    ) {
      return element;
    }
    if (element === limit) return null;
  }
  return null;
}
