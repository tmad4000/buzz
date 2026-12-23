import { TIMELINE_HEADER_INSET } from "@/shared/layout/chromeLayout";
export type VirtualizedReadingAnchor = {
  row: HTMLElement;
  key: string | undefined;
  topOffset: number;
  /**
   * The scroll position the anchor was last taken or restored at (bead
   * buzz-lanes-uqe): lets a restore tell an un-adopted external move of the
   * held row from genuine layout drift.
   */
  scrollTop: number;
};

export function isNearVirtualizedBottom(scroller: HTMLElement): boolean {
  return (
    scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 32
  );
}

/** A partially visible first row is still the reader's anchor. */
export function captureVirtualizedReadingAnchor(
  scroller: HTMLElement,
  preferred?: HTMLElement | null,
): VirtualizedReadingAnchor | null {
  const viewport = scroller.getBoundingClientRect();
  const row =
    preferred && scroller.contains(preferred)
      ? preferred
      : [...scroller.querySelectorAll<HTMLElement>("[data-message-id]")].find(
          (candidate) => {
            const rect = candidate.getBoundingClientRect();
            return rect.bottom > viewport.top && rect.top < viewport.bottom;
          },
        );
  if (!row) return null;
  return {
    row,
    key: row.dataset.messageRenderKey ?? row.dataset.messageId,
    topOffset: row.getBoundingClientRect().top - viewport.top,
    scrollTop: scroller.scrollTop,
  };
}

export function restoreVirtualizedReadingAnchor(
  scroller: HTMLElement,
  anchor: VirtualizedReadingAnchor,
): boolean {
  const row = scroller.contains(anchor.row)
    ? anchor.row
    : [...scroller.querySelectorAll<HTMLElement>("[data-message-id]")].find(
        (candidate) =>
          (candidate.dataset.messageRenderKey ??
            candidate.dataset.messageId) === anchor.key,
      );
  if (!row) return false;
  anchor.row = row;
  const drift =
    row.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top -
    anchor.topOffset;
  if (Math.abs(drift) > 0.5) scroller.scrollTop += drift;
  anchor.scrollTop = scroller.scrollTop;
  return true;
}

export function hasVirtualizedReadingInput(scroller: HTMLElement): boolean {
  const doc = scroller.ownerDocument;
  const selection = doc.getSelection?.();
  if (
    selection &&
    !selection.isCollapsed &&
    ((selection.anchorNode && scroller.contains(selection.anchorNode)) ||
      (selection.focusNode && scroller.contains(selection.focusNode)))
  )
    return true;
  const active = doc.activeElement;
  return (
    active instanceof HTMLElement &&
    scroller.contains(active) &&
    (active.closest("[data-message-id], [data-holds-reading-position]") !==
      null ||
      // Any control of an inline draft's own composer (Send, toolbar): the
      // reader is still acting in that draft. Without this, pressing Send
      // moved focus off the editor, the reader counted as idle near the
      // bottom, and the bottom pin moved Send between mousedown and mouseup
      // (inline-threads.spec.ts:8, lines 82 and 266; lane diag d120-ec2diag3).
      active.closest(
        "[data-testid='inline-thread'] [data-testid='message-composer']",
      ) !== null ||
      (active.closest("[data-testid='inline-thread']") !== null &&
        (active.isContentEditable ||
          active.closest("input, textarea, [contenteditable='true']") !==
            null)))
  );
}

/** Prefer the visible row being selected/acted on over an unrelated first row. */
export function preferredVirtualizedReadingRow(
  scroller: HTMLElement,
): HTMLElement | null {
  const doc = scroller.ownerDocument;
  const viewport = scroller.getBoundingClientRect();
  const visibleRow = (node: Node | null): HTMLElement | null => {
    const element = node instanceof HTMLElement ? node : node?.parentElement;
    const row = element?.closest<HTMLElement>(
      "[data-message-id], [data-outbox-id], [data-testid='message-input'], input, textarea",
    );
    if (!row || !scroller.contains(row)) return null;
    const rect = row.getBoundingClientRect();
    return rect.bottom > viewport.top && rect.top < viewport.bottom
      ? row
      : null;
  };
  const selection = doc.getSelection?.();
  if (selection && !selection.isCollapsed) {
    const selected =
      visibleRow(selection.anchorNode) ?? visibleRow(selection.focusNode);
    if (selected) return selected;
  }
  const active = doc.activeElement;
  if (!(active instanceof HTMLElement) || !scroller.contains(active))
    return null;
  const inline = active.closest<HTMLElement>("[data-testid='inline-thread']");
  if (
    !inline ||
    !(
      active.isContentEditable ||
      active.closest("input, textarea, [contenteditable='true']")
    )
  )
    return null;
  // The focused editor is a sibling of its message articles in production.
  // Its transport reply target can be a different, stationary visible row;
  // anchoring that target would still let the editor/caret drift.
  // Hold the composer's own max-height scroller (message-input-scroll), not
  // the editor inside it: as a long draft scrolls there, the editor's box
  // moves up while what the reader sees stays put, and holding the editor's
  // top dragged the timeline along (12.3 hotfix, review r2).
  const held =
    active.closest<HTMLElement>("[data-testid='message-input-scroll']") ??
    active;
  const editorRect = held.getBoundingClientRect();
  if (editorRect.bottom > viewport.top && editorRect.top < viewport.bottom)
    return held;
  const composer = active.closest<HTMLElement>(
    "[data-testid='message-composer']",
  );
  if (composer) {
    const rect = composer.getBoundingClientRect();
    if (rect.bottom > viewport.top && rect.top < viewport.bottom)
      return composer;
  }
  // Compatibility for a focused inline control inside an actual message row.
  return visibleRow(active.parentElement);
}

/**
 * The floating channel header's height as the timeline's scroll padding: the
 * same token as the scroller's top padding (bead buzz-lanes-04t), so an
 * adopted reveal lands below the header even when it wraps beside the rail.
 */
export const TIMELINE_HEADER_SCROLL_PADDING = TIMELINE_HEADER_INSET;

/**
 * Bead buzz-lanes-g1d gave the timeline scroller scroll-padding-top so an
 * adopted scrollIntoView lands below the floating header. At the live bottom
 * that padding only did harm (fix/119-ec2-held-publish): Chrome's
 * scroll-into-view-if-needed of an already visible control nudged the
 * bottom-clamped scroller by 1px, and virtua answered that scroll by setting
 * pointer-events: none on the rows for its scrolling window, so the click
 * that followed hit the bare timeline. Keep the padding only away from the
 * bottom. It depends on scroll position alone: who holds the timeline
 * (hover, focus) never changes scroll geometry, since toggling it on a
 * hover at the bottom lost the hover-then-click that followed
 * (messaging.spec.ts:4208, lane d120-n2-4208). An adopted reveal from the
 * bottom gets its header clearance from useVirtualizedBottomSettle.
 */
export function syncTimelineHeaderScrollPadding(scroller: HTMLElement) {
  if (!scroller.style) return;
  const next = isNearVirtualizedBottom(scroller)
    ? ""
    : TIMELINE_HEADER_SCROLL_PADDING;
  if (scroller.style.scrollPaddingTop !== next)
    scroller.style.scrollPaddingTop = next;
}

/**
 * A Reply reveal (bead buzz-lanes-ec2) owns the timeline's position for a
 * moment: its smooth scroll lands in the frame where the reply composer
 * grows, which g1d otherwise reads as layout compensation and corrects back
 * to the editor's old offset (lane run d120-eg-is :17: writes scrollIntoView,
 * scrollTop 904->846, scrollIntoView). Long enough for a smooth reveal and
 * ec2's settle check; each reveal call renews it.
 */
const REPLY_REVEAL_HOLD_MS = 1000;
const REPLY_REVEAL_ATTRIBUTE = "data-buzz-reply-reveal-until";

export function markReplyReveal(scroller: HTMLElement) {
  scroller.setAttribute(
    REPLY_REVEAL_ATTRIBUTE,
    String(performance.now() + REPLY_REVEAL_HOLD_MS),
  );
}

export function isReplyRevealInFlight(scroller: HTMLElement): boolean {
  const until = Number(scroller.getAttribute?.(REPLY_REVEAL_ATTRIBUTE));
  return Number.isFinite(until) && until > performance.now();
}

/**
 * Bead buzz-lanes-uqe (hover-anchor extension): is a scroll that landed in a
 * layout-change frame the layout's own compensation? Judged by the HELD ROW,
 * not by the content total (review REVIEW-121-UQE2-SONNET M1/M2):
 * compensation keeps the anchored row where it was on screen (virtua shifts
 * scrollTop by the growth above it, sometimes a little more or less), while a
 * scroll that merely exposed new rows (scrollIntoView, find-in-page,
 * automation) carries the row with it: the row moves opposite to the scroll
 * by about the scroll distance (lane d121c: -292 px). `anchorDrift` is the
 * row's screen offset change (+ = moved down). Independent of what changed
 * below the row and of when the content ResizeObserver runs.
 */
export function isLayoutCompensation(
  scrollDelta: number,
  anchorDrift: number,
): boolean {
  const carriedByScroll =
    scrollDelta !== 0 &&
    Math.sign(anchorDrift) === -Math.sign(scrollDelta) &&
    Math.abs(anchorDrift) > Math.max(4, Math.abs(scrollDelta) / 2);
  return !carriedByScroll;
}

/** How far the anchored row moved on screen since capture, or null if gone. */
export function readingAnchorDrift(
  scroller: HTMLElement,
  anchor: VirtualizedReadingAnchor,
): number | null {
  const row = scroller.contains(anchor.row)
    ? anchor.row
    : [...scroller.querySelectorAll<HTMLElement>("[data-message-id]")].find(
        (candidate) =>
          (candidate.dataset.messageRenderKey ??
            candidate.dataset.messageId) === anchor.key,
      );
  if (!row) return null;
  return (
    row.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top -
    anchor.topOffset
  );
}

/**
 * Bead buzz-lanes-2q6 (review REVIEW-121-STACK-SONNET M2): did a reveal land
 * something under the floating header? scrollIntoView({ block: "nearest" })
 * of a control above the view aligns its top exactly with the scroller top,
 * which the header (the scroller's top padding) covers. Only then does the
 * header correction apply; a small upward scroll that leaves nothing aligned
 * there gets none.
 */
export function hasControlAlignedAtTop(scroller: HTMLElement): boolean {
  const top = scroller.getBoundingClientRect().top;
  for (const element of scroller.querySelectorAll<HTMLElement>(
    "[data-message-id], [data-message-id] *",
  ))
    if (Math.abs(element.getBoundingClientRect().top - top) <= 1) return true;
  return false;
}
