import * as React from "react";
import { type QueryClient, QueryClientContext } from "@tanstack/react-query";

import { hasPaintableChannelTimeline } from "../lib/channelTimelineAuthority";
import {
  captureTimelinePaintSnapshot,
  mountTimelinePaintSnapshot,
  readTimelinePaintSnapshot,
  realignTimelinePaintSnapshot,
  type TimelinePaintSnapshot,
} from "./timelinePaintSnapshot";

/** Upper bound on how long a copy may cover the real list. */
const MAX_COVER_MS = 2_000;
const STABLE_FRAMES_AT_BOTTOM = 3;
const STABLE_FRAMES_ELSEWHERE = 10;

/** Marks the real list container while a copy covers it. */
export const PAINT_SNAPSHOT_PENDING_ATTRIBUTE = "data-paint-snapshot-pending";

/** Input that would act on whatever sits under the pointer. */
const POINTER_INPUT = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
  "auxclick",
  "contextmenu",
  "touchstart",
  "wheel",
] as const;

function findScroller(container: HTMLElement | null) {
  return (
    container?.querySelector<HTMLElement>(
      '[data-buzz-conversation-scroll="true"]',
    ) ?? null
  );
}

/** The real list has rows and nothing pending (landing still to settle). */
function realListLanded(container: HTMLElement | null): boolean {
  const scroller = findScroller(container);
  return (
    scroller?.querySelector("[data-message-id]") != null &&
    container?.querySelector('[data-render-pending="true"]') == null
  );
}

/**
 * Covers the real timeline with the channel's last painted copy until the
 * real list has mounted and landed (scroll geometry stable), or MAX_COVER_MS
 * passes. Pointer input over the timeline is held back until then: until the
 * landing settles, the hidden list may not be where the copy shows it. That
 * is a few frames after rows exist. Keys are left alone (they act on focus,
 * not on what the copy shows) and never reveal the list early.
 */
export function TimelinePaintSnapshotOverlay({
  containerRef,
  onHandOver,
  snapshot,
}: {
  containerRef: React.RefObject<HTMLElement | null>;
  onHandOver: () => void;
  snapshot: TimelinePaintSnapshot;
}) {
  const overlayRef = React.useRef<HTMLDivElement>(null);
  const handOver = React.useEffectEvent(onHandOver);

  React.useLayoutEffect(() => {
    const overlay = overlayRef.current;
    if (
      !overlay ||
      !mountTimelinePaintSnapshot(overlay, snapshot, containerRef.current)
    ) {
      handOver();
      return;
    }
    overlay.dataset.paintSnapshot = "painted";
  }, [containerRef, snapshot]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new snapshot restarts the cover (timers, input hold) even if the overlay is reused.
  React.useEffect(() => {
    const start = performance.now();
    let frame = 0;
    let lastTop = -1;
    let lastHeight = -1;
    let stableFrames = 0;
    const check = () => {
      if (overlayRef.current) realignTimelinePaintSnapshot(overlayRef.current);
      const container = containerRef.current;
      const scroller = findScroller(container);
      if (realListLanded(container) && scroller) {
        const top = scroller.scrollTop;
        const height = scroller.scrollHeight;
        stableFrames =
          top === lastTop && height === lastHeight ? stableFrames + 1 : 0;
        lastTop = top;
        lastHeight = height;
        const atBottom = height - top - scroller.clientHeight <= 32;
        if (
          stableFrames >=
          (atBottom ? STABLE_FRAMES_AT_BOTTOM : STABLE_FRAMES_ELSEWHERE)
        ) {
          handOver();
          return;
        }
      }
      if (performance.now() - start >= MAX_COVER_MS) {
        handOver();
        return;
      }
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    // rAF stalls in a hidden window; the cap must not.
    const backstop = window.setTimeout(() => handOver(), MAX_COVER_MS);
    // On the container, not the window: input elsewhere (sidebar, composer)
    // keeps its passive fast path.
    const container = containerRef.current;
    const hold = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const options = { capture: true, passive: false } as const;
    for (const type of POINTER_INPUT) {
      container?.addEventListener(type, hold, options);
    }
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(backstop);
      for (const type of POINTER_INPUT) {
        container?.removeEventListener(type, hold, options);
      }
    };
  }, [containerRef, snapshot]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
      data-paint-snapshot=""
      inert
      ref={overlayRef}
    />
  );
}

const COVERED_STYLE: React.CSSProperties = { opacity: 0 };

/**
 * Decides, once per channel entry, whether a painted copy covers the real
 * list, and returns the props the timeline applies. Only a channel whose
 * cached timeline paints at once (fetched or persisted rows) is covered: a
 * cold channel would reveal a skeleton from under its copy. Off without a query
 * client (isolated component tests) and for entries that land somewhere other
 * than the live bottom: deep links, find-in-channel, and unread landings
 * (a reader with a read position and an unread message).
 */
export function useTimelinePaintSnapshot(
  channelId: string | null,
  eligible: boolean,
) {
  const queryClient = React.useContext(QueryClientContext) ?? null;
  const entryRef = React.useRef<{
    channelId: string | null | undefined;
    snapshot: TimelinePaintSnapshot | null;
  }>({ channelId: undefined, snapshot: null });
  if (entryRef.current.channelId !== channelId) {
    entryRef.current = {
      channelId,
      snapshot:
        queryClient &&
        channelId &&
        eligible &&
        hasPaintableChannelTimeline(queryClient, channelId)
          ? readTimelinePaintSnapshot(queryClient, channelId)
          : null,
    };
  }
  const [handedOver, setHandedOver] =
    React.useState<TimelinePaintSnapshot | null>(null);
  const entrySnapshot = entryRef.current.snapshot;
  const snapshot = entrySnapshot !== handedOver ? entrySnapshot : null;
  const handOver = React.useCallback(() => {
    setHandedOver(entryRef.current.snapshot);
  }, []);
  // The entry stopped qualifying (an unread landing or a target arrived):
  // the real list is about to move away from the copied view.
  const lostEligibility = snapshot !== null && !eligible;
  React.useLayoutEffect(() => {
    if (lostEligibility) handOver();
  }, [handOver, lostEligibility]);
  return {
    containerProps: snapshot
      ? { [PAINT_SNAPSHOT_PENDING_ATTRIBUTE]: "", style: COVERED_STYLE }
      : {},
    handOver,
    queryClient,
    snapshot,
  };
}

/**
 * Renders nothing; copies the painted list when its keyed container is torn
 * down (channel switch or leaving the channel screen). Lives inside that
 * container because React runs a deleted subtree's layout cleanups before it
 * detaches the subtree's DOM, so the list is still laid out here.
 */
export function TimelinePaintSnapshotCapture({
  channelId,
  containerRef,
  queryClient,
}: {
  channelId: string | null;
  containerRef: React.RefObject<HTMLElement | null>;
  queryClient: QueryClient | null;
}) {
  React.useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !queryClient || !channelId) return;
    return () => {
      // A copy still covering this list means it never landed: keep the
      // previous copy rather than capturing a half-landed one.
      if (container.hasAttribute(PAINT_SNAPSHOT_PENDING_ATTRIBUTE)) return;
      const scroller = container.querySelector(
        '[data-buzz-conversation-scroll="true"]',
      );
      captureTimelinePaintSnapshot(
        queryClient,
        channelId,
        scroller?.parentElement ?? null,
        container,
      );
    };
  }, [channelId, containerRef, queryClient]);
  return null;
}
