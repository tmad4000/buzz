import * as React from "react";
import type { VListHandle } from "virtua";
import {
  captureVirtualizedReadingAnchor,
  hasVirtualizedReadingInput,
  isNearVirtualizedBottom,
  hasControlAlignedAtTop,
  isLayoutCompensation,
  isReplyRevealInFlight,
  readingAnchorDrift,
  preferredVirtualizedReadingRow,
  restoreVirtualizedReadingAnchor,
  syncTimelineHeaderScrollPadding,
  type VirtualizedReadingAnchor,
} from "./virtualizedReadingAnchor";
import { isKeyboardFocus, revealFocusedControl } from "./focusReveal";
import { keepFocusedInlineCaretVisible } from "../lib/replyReveal";

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);
const SCROLL_INTENT_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
  " ",
]);
function isEditableKeyboardTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("input, textarea, select, [contenteditable='true']") !==
        null)
  );
}

/** How long a pin to the bottom may still be landing (virtua frames). */
const PIN_SETTLE_MS = 300;
/**
 * How long after a pin virtua may still re-apply it. Its scheduler re-applies
 * a scrollToIndex target on each item measurement and stops after 150 ms
 * without one (a fresh 150 ms per measurement; timers run late under load).
 * Lane d121x smk-diag: the re-apply came 15-192 ms after the loop's
 * previous write. Kept tight, because superseding a pin that already
 * finished is not free (see releaseInFlightPin).
 */
const PIN_IN_FLIGHT_MS = 250;
/** Quiet time after an adopted reveal's last scroll before clearing the header. */
const HEADER_CLEARANCE_SETTLE_MS = 120;
/** Smaller upward moves are nudges, not reveals. */
const HEADER_CLEARANCE_MIN_PX = 4;

/**
 * Did a move that began at `fromScrollTop` start at the live bottom, where
 * the header scroll padding is off (syncTimelineHeaderScrollPadding's 32 px
 * band)? Bead buzz-lanes-2q6.
 */
function startedAtLiveBottom(scroller: HTMLElement, fromScrollTop: number) {
  return scroller.scrollHeight - scroller.clientHeight - fromScrollTop <= 32;
}

function isRowInView(scroller: HTMLElement, row: HTMLElement) {
  const view = scroller.getBoundingClientRect();
  const rect = row.getBoundingClientRect();
  return rect.bottom > view.top && rect.top < view.bottom;
}

/** One geometry owner: bottom intent or a reading anchor, never both. */
export function useVirtualizedBottomSettle(
  hostRef: React.RefObject<HTMLDivElement | null>,
  listRef: React.RefObject<VListHandle | null>,
  itemsLengthRef: React.RefObject<number>,
  onReadingIntentChange?: (atBottom: boolean) => void,
) {
  const onReadingIntentChangeRef = React.useRef(onReadingIntentChange);
  onReadingIntentChangeRef.current = onReadingIntentChange;
  const bottomIntentRef = React.useRef(false);
  const frameRef = React.useRef<number | null>(null);
  const hoveredRowRef = React.useRef<HTMLElement | null>(null);
  const anchorRef = React.useRef<VirtualizedReadingAnchor | null>(null);
  const navigationOwnsPositionRef = React.useRef(false);
  const readingRestorationRef = React.useRef<symbol | null>(null);
  const correctedScrollTopRef = React.useRef<number | null>(null);
  const readerScrollPendingRef = React.useRef(false);
  // 12.3 hotfix (review REVIEW-123-HOTFIX-SONNET (1)): the caret is followed
  // only after the reader typed or moved the caret in a focused inline
  // editor, and no longer once they scrolled (wheel, touch, scroll keys).
  const caretFollowRef = React.useRef(false);
  // When the hook last pinned to the bottom (review REVIEW-121-UQE-SONNET
  // M1): a pin's scroll, and virtua's follow-up frames for it, are the hook's
  // own and never "the reader leaving the live tail".
  const pinnedAtRef = React.useRef(Number.NEGATIVE_INFINITY);
  // Arms the 2q6 header correction from outside the scroll listeners (the
  // restore-time recapture below; review REVIEW-121-RESTORE-SONNET).
  const armHeaderClearanceRef = React.useRef<(() => void) | null>(null);
  // Content or viewport resized this frame: the next scroll may be layout
  // compensation (virtua's or ours), which the anchor must keep correcting.
  const layoutChangedRef = React.useRef(false);
  const getScroller = React.useCallback(() => {
    const node = hostRef.current?.firstElementChild;
    return node instanceof HTMLDivElement ? node : null;
  }, [hostRef]);
  const cancelFrame = React.useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
  }, []);
  const hasReadingInteraction = React.useCallback((scroller: HTMLElement) => {
    const hovered = hoveredRowRef.current;
    if (hovered && !scroller.contains(hovered)) hoveredRowRef.current = null;
    return (
      hoveredRowRef.current !== null || hasVirtualizedReadingInput(scroller)
    );
  }, []);
  const cancel = React.useCallback(() => {
    caretFollowRef.current = false;
    bottomIntentRef.current = false;
    navigationOwnsPositionRef.current = true;
    anchorRef.current = null;
    cancelFrame();
  }, [cancelFrame]);
  const beginReadingRestoration = React.useCallback(() => {
    cancel();
    const restoration = Symbol();
    readingRestorationRef.current = restoration;
    return () => {
      if (readingRestorationRef.current !== restoration) return;
      readingRestorationRef.current = null;
      // A focus or pointer event may have sampled the old viewport mid-return.
      anchorRef.current = null;
    };
  }, [cancel]);

  const preserveReadingPosition = React.useCallback((): boolean => {
    if (readingRestorationRef.current !== null) return true;
    const scroller = getScroller();
    if (!scroller) return false;
    const reading = hasReadingInteraction(scroller);
    const result = ((): boolean => {
      if (reading) {
        bottomIntentRef.current = false;
        cancelFrame();
        const preferred =
          preferredVirtualizedReadingRow(scroller) ?? hoveredRowRef.current;
        if (
          !anchorRef.current ||
          (preferred && anchorRef.current.row !== preferred) ||
          // While a Reply reveal moves the timeline, follow it: restoring the
          // pre-reveal offset would undo the reveal.
          isReplyRevealInFlight(scroller)
        ) {
          anchorRef.current = captureVirtualizedReadingAnchor(
            scroller,
            preferred,
          );
        }
      } else if (bottomIntentRef.current) {
        return false;
      } else if (!anchorRef.current && !isNearVirtualizedBottom(scroller)) {
        anchorRef.current = captureVirtualizedReadingAnchor(scroller);
      }
      const anchor = anchorRef.current;
      if (!anchor) return reading;
      // Bead buzz-lanes-uqe (lane d121r, diag-1628 hovered 3/16): an external
      // move that carried the held row (a scrollIntoView) can reach this
      // correction before its scroll event, or without adoption taking it, and
      // restoring the STALE anchor reverted the reveal (882 -> 1897). Decide
      // here as adoption does: if the timeline moved since the anchor was
      // taken and the row moved with it, adopt the move; genuine layout drift
      // (no matching scroll movement) and compensation are still restored.
      const moved = scroller.scrollTop - anchor.scrollTop;
      if (Math.abs(moved) > 0.5 && !isReplyRevealInFlight(scroller)) {
        const drift = readingAnchorDrift(scroller, anchor);
        if (drift !== null && !isLayoutCompensation(moved, drift)) {
          const recaptured = captureVirtualizedReadingAnchor(
            scroller,
            scroller.contains(anchor.row) ? anchor.row : null,
          );
          anchorRef.current = recaptured;
          // Nothing left to hold: don't claim the position (review, low).
          if (!recaptured) return reading;
          // This recapture can run before the reveal's scroll event, which
          // then reads as compensation (drift 0) and never reaches adoption,
          // the only other place that arms the 2q6 header correction. An
          // upward move that STARTED at the live bottom (where the header
          // scroll padding is off) arms it here as well. Judged by where the
          // move started: a ResizeObserver frame has usually re-synced the
          // padding for the new position by now.
          if (
            -moved > HEADER_CLEARANCE_MIN_PX &&
            startedAtLiveBottom(scroller, anchor.scrollTop)
          )
            armHeaderClearanceRef.current?.();
          return true;
        }
      }
      const before = scroller.scrollTop;
      const restored = restoreVirtualizedReadingAnchor(scroller, anchor);
      if (scroller.scrollTop !== before)
        correctedScrollTopRef.current = scroller.scrollTop;
      return restored || reading;
    })();
    // 12.3 hotfix: while the reader types in an inline reply composer, its
    // caret stays visible above the composer dock and below the header,
    // whatever the anchor restore just did (lane d123r). Not while a Reply
    // reveal is moving the timeline: that reveal places the composer itself.
    if (
      reading &&
      caretFollowRef.current &&
      !isReplyRevealInFlight(scroller) &&
      keepFocusedInlineCaretVisible(scroller)
    ) {
      correctedScrollTopRef.current = scroller.scrollTop;
      anchorRef.current = captureVirtualizedReadingAnchor(
        scroller,
        preferredVirtualizedReadingRow(scroller),
      );
      return true;
    }
    return result;
  }, [cancelFrame, getScroller, hasReadingInteraction]);

  const pinToBottom = React.useCallback((): boolean => {
    const scroller = getScroller();
    const list = listRef.current;
    const lastIndex = itemsLengthRef.current - 1;
    if (!scroller || !list || lastIndex < 0 || !bottomIntentRef.current)
      return false;
    if (
      list.scrollSize - list.viewportSize - list.scrollOffset > 1 ||
      !Number.isFinite(list.scrollSize - list.viewportSize - list.scrollOffset)
    ) {
      const before = scroller.scrollTop;
      list.scrollToIndex(lastIndex, { align: "end" });
      pinnedAtRef.current = performance.now();
      // Mark the pin as a correction, like the anchor restore does, so its
      // scroll event is recognised even if content grew in between.
      if (scroller.scrollTop !== before)
        correctedScrollTopRef.current = scroller.scrollTop;
    }
    return true;
  }, [getScroller, itemsLengthRef, listRef]);

  // Explicit mount/own-send navigation may intentionally leave a reading anchor.
  const settle = React.useCallback((): boolean => {
    cancelFrame();
    anchorRef.current = null;
    hoveredRowRef.current = null;
    navigationOwnsPositionRef.current = false;
    bottomIntentRef.current = true;
    return pinToBottom();
  }, [cancelFrame, pinToBottom]);
  const settleAfterLayout = React.useCallback((): boolean => {
    const scroller = getScroller();
    if (
      !scroller ||
      preserveReadingPosition() ||
      navigationOwnsPositionRef.current
    )
      return false;
    if (!bottomIntentRef.current && !isNearVirtualizedBottom(scroller))
      return false;
    bottomIntentRef.current = true;
    return pinToBottom();
  }, [getScroller, pinToBottom, preserveReadingPosition]);
  const isBottomPinned = React.useCallback(() => {
    const scroller = getScroller();
    return (
      !!scroller && bottomIntentRef.current && !hasReadingInteraction(scroller)
    );
  }, [getScroller, hasReadingInteraction]);
  const correctPosition = React.useCallback(() => {
    if (!preserveReadingPosition()) pinToBottom();
  }, [pinToBottom, preserveReadingPosition]);
  const scheduleCorrection = React.useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      correctPosition();
    });
  }, [correctPosition]);
  const resumeIfIdleAtBottom = React.useCallback(() => {
    const scroller = getScroller();
    if (
      !scroller ||
      navigationOwnsPositionRef.current ||
      hasReadingInteraction(scroller)
    )
      return;
    if (!isNearVirtualizedBottom(scroller)) {
      // Once hover/edit ownership ends in history, the first visible row is
      // the continuing reading anchor, rather than a no-longer-hovered row.
      anchorRef.current = captureVirtualizedReadingAnchor(scroller);
      return;
    }
    anchorRef.current = null;
    bottomIntentRef.current = true;
    onReadingIntentChangeRef.current?.(true);
    scheduleCorrection();
  }, [getScroller, hasReadingInteraction, scheduleCorrection]);

  React.useLayoutEffect(() => {
    const scroller = getScroller();
    if (!scroller) return;
    const retireForNavigation = () => {
      // Review REVIEW-121-STACK-SONNET M1: the reader's own scroll input
      // cancels a pending header correction (bead buzz-lanes-2q6), which
      // would otherwise shift the view after the reader took over.
      clearTimeout(headerClearance);
      headerClearance = undefined;
      caretFollowRef.current = false;
      bottomIntentRef.current = false;
      navigationOwnsPositionRef.current = false;
      hoveredRowRef.current = null;
      readerScrollPendingRef.current = true;
      anchorRef.current = captureVirtualizedReadingAnchor(scroller);
      cancelFrame();
      onReadingIntentChangeRef.current?.(false);
    };
    const pointerDown = (event: PointerEvent) => {
      if (event.target === scroller) retireForNavigation();
    };
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) retireForNavigation();
    };
    const pointerMove = (event: PointerEvent) => {
      const row =
        event.target instanceof HTMLElement
          ? event.target.closest<HTMLElement>("[data-message-id]")
          : null;
      if (row && scroller.contains(row)) {
        const preferred = preferredVirtualizedReadingRow(scroller) ?? row;
        if (anchorRef.current?.row !== preferred)
          anchorRef.current = captureVirtualizedReadingAnchor(
            scroller,
            preferred,
          );
        hoveredRowRef.current = row;
        bottomIntentRef.current = false;
        cancelFrame();
        onReadingIntentChangeRef.current?.(false);
      } else {
        hoveredRowRef.current = null;
        resumeIfIdleAtBottom();
      }
    };
    const pointerLeave = () => {
      hoveredRowRef.current = null;
      resumeIfIdleAtBottom();
    };
    const readingInput = () => {
      if (hasReadingInteraction(scroller)) {
        preserveReadingPosition();
        onReadingIntentChangeRef.current?.(false);
      } else resumeIfIdleAtBottom();
    };
    // A control reached from the keyboard in a row is uncovered from under the
    // header chrome or composer (bead buzz-lanes-wi8), and that position
    // becomes the reading anchor so later corrections keep it. Pointer focus
    // and editable targets keep native behavior.
    const focusIn = (event: FocusEvent) => {
      readingInput();
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("[data-message-id]") &&
        !isEditableKeyboardTarget(target) &&
        isKeyboardFocus(target) &&
        revealFocusedControl(scroller, target) &&
        anchorRef.current
      )
        anchorRef.current = captureVirtualizedReadingAnchor(
          scroller,
          preferredVirtualizedReadingRow(scroller),
        );
    };
    const focusOut = (event: FocusEvent) => {
      // The reader left the inline editor: stop following its caret.
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("[data-testid='inline-thread']")
      )
        caretFollowRef.current = false;
      queueMicrotask(readingInput);
    };
    // Typing or moving the caret in a focused inline editor: follow it.
    const caretIntent = (event: Event) => {
      const key = (event as Partial<KeyboardEvent>).key;
      if (typeof key === "string" && MODIFIER_KEYS.has(key)) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        scroller.contains(target) &&
        target.closest("[data-testid='inline-thread']") &&
        (target.isContentEditable ||
          target.closest("[contenteditable='true']") !== null)
      )
        caretFollowRef.current = true;
    };
    const keyDown = (event: KeyboardEvent) => {
      if (
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.target instanceof Node &&
        scroller.contains(event.target) &&
        !isEditableKeyboardTarget(event.target) &&
        SCROLL_INTENT_KEYS.has(event.key)
      )
        retireForNavigation();
    };
    // Lane d121x smk-diag (smoke :1045): nothing in virtua cancels a pending
    // scrollToIndex on the reader's input, so a pin still in flight pulled
    // the reader straight back to the bottom when the rows they scrolled to
    // measured. A newly scheduled scroll cancels virtua's pending one: hand
    // it the reader's own offset, once per pin. Only when the reader really
    // took over (bottom intent retired): a stale pending flag (a wheel at a
    // boundary, a nested scroller, PageDown at the bottom) must not let a
    // later pin's own scroll cancel that pin partway (review
    // REVIEW-121D-SMK-OPT1-SONNET).
    // Residual risk: the superseding scroll is itself a virtua schedule, so
    // until 150 ms pass without a measurement it re-applies the offset where
    // the reader's first scroll landed. A second wheel, momentum or a smooth page
    // scroll in that window, most likely into rows still measuring, can be
    // nudged back to that offset once.
    const releaseInFlightPin = () => {
      if (
        bottomIntentRef.current ||
        performance.now() - pinnedAtRef.current > PIN_IN_FLIGHT_MS
      )
        return;
      pinnedAtRef.current = Number.NEGATIVE_INFINITY;
      listRef.current?.scrollTo(scroller.scrollTop);
    };
    const scroll = () => {
      syncTimelineHeaderScrollPadding(scroller);
      if (correctedScrollTopRef.current === scroller.scrollTop) {
        correctedScrollTopRef.current = null;
        readerScrollPendingRef.current = false;
        return;
      }
      if (readerScrollPendingRef.current) {
        readerScrollPendingRef.current = false;
        releaseInFlightPin();
        anchorRef.current = captureVirtualizedReadingAnchor(
          scroller,
          preferredVirtualizedReadingRow(scroller),
        );
        resumeIfIdleAtBottom();
        return;
      }
      // Bead buzz-lanes-uqe: an external scroll (scrollIntoView, find-in-page,
      // automation; not a correction, not the reader's own input, not layout
      // compensation) that leaves the bottom band while the timeline follows
      // the live tail leaves it, the way a wheel does. Otherwise the next
      // row measurement pinned it straight back to the bottom, again and
      // again (lane diag-1434: 54 scrolls in 30 s, the click never landed).
      if (
        bottomIntentRef.current &&
        !layoutChangedRef.current &&
        !isNearVirtualizedBottom(scroller) &&
        // Not the hook's own pin still landing (virtua may apply it over a
        // few frames, so no single scrollTop matches).
        performance.now() - pinnedAtRef.current > PIN_SETTLE_MS
      ) {
        bottomIntentRef.current = false;
        navigationOwnsPositionRef.current = false;
        cancelFrame();
        anchorRef.current = captureVirtualizedReadingAnchor(
          scroller,
          preferredVirtualizedReadingRow(scroller),
        );
        onReadingIntentChangeRef.current?.(false);
        return;
      }
      if (!bottomIntentRef.current && !hasReadingInteraction(scroller)) {
        // Virtua can compensate a prepend before the scroll event arrives.
        // If restoration already accepted that offset, keep the original row:
        // a newly inserted row above it may still change height as it measures.
        const anchor = anchorRef.current;
        if (
          anchor?.scrollTop === scroller.scrollTop &&
          scroller.contains(anchor.row) &&
          isRowInView(scroller, anchor.row) &&
          !isNearVirtualizedBottom(scroller)
        )
          return;
        anchorRef.current = captureVirtualizedReadingAnchor(scroller);
        resumeIfIdleAtBottom();
      }
    };
    // Bead buzz-lanes-g1d: while the reader holds a row (hover, focused
    // draft, selection), corrections restore its anchor after every render.
    // A scroll that neither the reader's own input nor layout compensation
    // caused (scrollIntoView, find-in-page, focus scrolling, automation) is
    // a deliberate move, so adopt it as the new anchor. Capture on the parent
    // runs before virtua's own scroll listener re-renders and corrects.
    syncTimelineHeaderScrollPadding(scroller);
    const host = scroller.parentElement;
    let lastAdoptScrollTop = scroller.scrollTop;
    // Judged by the held row, before any correction runs (this listener is
    // capture-phase on the parent): unknown (no anchor or row gone) stays
    // compensation, as before.
    const isLayoutCompensationForAnchor = (scrollDelta: number) => {
      const anchor = anchorRef.current;
      const drift = anchor ? readingAnchorDrift(scroller, anchor) : null;
      return drift === null || isLayoutCompensation(scrollDelta, drift);
    };
    // Bead buzz-lanes-2q6 (inline-threads :1608, lane d120-nt-is): a reveal
    // adopted while the reader holds a row at the live bottom, where the
    // header scroll padding is off, lands its target at the scroller top,
    // under the floating header. Once that upward scroll settles, move the
    // content down by the header inset, once. Debounced rather than on
    // scrollend: Buzz on macOS runs in WKWebView, which has no scrollend.
    // Not for Reply reveals (ec2 adds the header to its own margin) or small
    // nudges.
    let headerClearance: ReturnType<typeof setTimeout> | undefined;
    const clearHeaderAfterReveal = () => {
      headerClearance = undefined;
      if (!scroller.isConnected || !hasReadingInteraction(scroller)) return;
      // Only when the reveal really left a control under the header (M2).
      if (!hasControlAlignedAtTop(scroller)) return;
      const view = scroller.ownerDocument.defaultView;
      const header = Number.parseFloat(
        view?.getComputedStyle(scroller).paddingTop ?? "",
      );
      if (!Number.isFinite(header) || header <= 0) return;
      const before = scroller.scrollTop;
      scroller.scrollTop = Math.max(0, before - header);
      if (scroller.scrollTop === before) return;
      correctedScrollTopRef.current = scroller.scrollTop;
      lastAdoptScrollTop = scroller.scrollTop;
      anchorRef.current = captureVirtualizedReadingAnchor(
        scroller,
        preferredVirtualizedReadingRow(scroller),
      );
    };
    const armHeaderClearance = () => {
      clearTimeout(headerClearance);
      headerClearance = setTimeout(
        clearHeaderAfterReveal,
        HEADER_CLEARANCE_SETTLE_MS,
      );
    };
    armHeaderClearanceRef.current = armHeaderClearance;
    const adoptExternalScroll = (event: Event) => {
      if (event.target !== scroller) return;
      const scrollDelta = scroller.scrollTop - lastAdoptScrollTop;
      lastAdoptScrollTop = scroller.scrollTop;
      // Still moving: wait for the reveal to settle.
      if (headerClearance !== undefined) armHeaderClearance();
      if (
        correctedScrollTopRef.current === scroller.scrollTop ||
        readerScrollPendingRef.current ||
        // In a layout-change frame only genuine compensation is skipped. A
        // Reply reveal's scroll shares its frame with the composer's growth,
        // and a scroll that exposed new rows makes them measure in its frame
        // (bead buzz-lanes-uqe; lane d121c): both are deliberate.
        (layoutChangedRef.current &&
          !isReplyRevealInFlight(scroller) &&
          isLayoutCompensationForAnchor(scrollDelta)) ||
        bottomIntentRef.current ||
        !anchorRef.current ||
        !hasReadingInteraction(scroller)
      )
        return;
      // An external scroll the reader did not type (find, automation, another
      // reveal): it owns the position now, not the caret (review r2 (a)).
      caretFollowRef.current = false;
      anchorRef.current = captureVirtualizedReadingAnchor(
        scroller,
        preferredVirtualizedReadingRow(scroller),
      );
      if (
        -scrollDelta > HEADER_CLEARANCE_MIN_PX &&
        // Where the move started, not the padding now: an earlier
        // ResizeObserver frame may already have re-synced it.
        startedAtLiveBottom(scroller, scroller.scrollTop - scrollDelta) &&
        !isReplyRevealInFlight(scroller)
      )
        armHeaderClearance();
    };
    host?.addEventListener("scroll", adoptExternalScroll, {
      capture: true,
      passive: true,
    });
    scroller.addEventListener("pointerdown", pointerDown, { passive: true });
    scroller.addEventListener("pointermove", pointerMove, { passive: true });
    scroller.addEventListener("pointerleave", pointerLeave, { passive: true });
    scroller.addEventListener("touchmove", retireForNavigation, {
      passive: true,
    });
    scroller.addEventListener("wheel", wheel, { passive: true });
    scroller.addEventListener("keydown", caretIntent, true);
    scroller.addEventListener("input", caretIntent, true);
    scroller.addEventListener("pointerdown", caretIntent, true);
    scroller.addEventListener("focusin", focusIn);
    scroller.addEventListener("focusout", focusOut);
    scroller.addEventListener("scroll", scroll, { passive: true });
    scroller.ownerDocument.addEventListener("selectionchange", readingInput);
    window.addEventListener("keydown", keyDown, true);
    return () => {
      clearTimeout(headerClearance);
      armHeaderClearanceRef.current = null;
      host?.removeEventListener("scroll", adoptExternalScroll, {
        capture: true,
      });
      scroller.removeEventListener("pointerdown", pointerDown);
      scroller.removeEventListener("pointermove", pointerMove);
      scroller.removeEventListener("pointerleave", pointerLeave);
      scroller.removeEventListener("touchmove", retireForNavigation);
      scroller.removeEventListener("wheel", wheel);
      scroller.removeEventListener("keydown", caretIntent, true);
      scroller.removeEventListener("input", caretIntent, true);
      scroller.removeEventListener("pointerdown", caretIntent, true);
      scroller.removeEventListener("focusin", focusIn);
      scroller.removeEventListener("focusout", focusOut);
      scroller.removeEventListener("scroll", scroll);
      scroller.ownerDocument.removeEventListener(
        "selectionchange",
        readingInput,
      );
      window.removeEventListener("keydown", keyDown, true);
    };
  }, [
    cancelFrame,
    getScroller,
    hasReadingInteraction,
    listRef,
    preserveReadingPosition,
    resumeIfIdleAtBottom,
  ]);

  React.useLayoutEffect(() => {
    correctPosition();
  });
  React.useLayoutEffect(() => {
    const scroller = getScroller();
    const content = scroller?.firstElementChild;
    if (
      !scroller ||
      !(content instanceof HTMLElement) ||
      typeof ResizeObserver === "undefined"
    )
      return;
    // Reuse the existing measurement observer for both owners. It never writes
    // React state and coalesces physical corrections to one animation frame.
    let settledFrame: number | null = null;
    const observer = new ResizeObserver(() => {
      layoutChangedRef.current = true;
      syncTimelineHeaderScrollPadding(scroller);
      if (settledFrame !== null) cancelAnimationFrame(settledFrame);
      // Scroll events for this frame's compensation dispatch before the next
      // animation frame callbacks, so clear the flag only after them.
      settledFrame = requestAnimationFrame(() => {
        settledFrame = null;
        layoutChangedRef.current = false;
      });
      scheduleCorrection();
    });
    observer.observe(content);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      if (settledFrame !== null) cancelAnimationFrame(settledFrame);
    };
  }, [getScroller, scheduleCorrection]);
  React.useEffect(() => cancelFrame, [cancelFrame]);
  return {
    beginReadingRestoration,
    cancel,
    settle,
    settleAfterLayout,
    preserveReadingPosition,
    isBottomPinned,
  };
}
