import { markReplyReveal } from "../ui/virtualizedReadingAnchor";
type Span = { top: number; bottom: number };

/**
 * Scroll margins that make `scrollIntoView({ block: "nearest" })` of a reply
 * composer also clear the floating composer dock (`coveredBottom`) and keep
 * the replied-to message above it in view (bead buzz-lanes-ec2). The top
 * margin reaches up to the target but is capped so the composer itself
 * always fits in the snapport; a margin of 0 everywhere is plain "nearest".
 */
export function replyRevealMargins(
  input: Span,
  target: Span | null,
  snapport: Span,
  coveredBottom: number,
): { top: number; bottom: number } {
  const bottom = Math.max(0, coveredBottom);
  const room =
    snapport.bottom - snapport.top - bottom - (input.bottom - input.top);
  const wanted = target && target.top < input.top ? input.top - target.top : 0;
  return { top: Math.max(0, Math.min(wanted, room)), bottom };
}

/** Whether `span`, grown by `margins`, already sits inside the snapport. */
export function isRevealed(
  span: Span,
  margins: { top: number; bottom: number },
  snapport: Span,
): boolean {
  return (
    span.top - margins.top >= snapport.top - 0.5 &&
    span.bottom + margins.bottom <= snapport.bottom + 0.5
  );
}

/** A finite CSS length in px, or 0. */
const px = (value: string) => {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * How far the scroller's own scroll padding falls short of its top inset
 * (the floating channel header is the timeline's top padding). The timeline
 * keeps header scroll padding only away from its live bottom
 * (syncTimelineHeaderScrollPadding), so a reveal adds the rest itself.
 */
export function missingTopScrollPadding(scroller: HTMLElement): number {
  const style = getComputedStyle(scroller);
  return Math.max(0, px(style.paddingTop) - px(style.scrollPaddingTop));
}

/**
 * The scroller's visible box minus its top inset (scroll padding, or the
 * header padding when larger) and its bottom scroll padding (the snapport).
 */
export function snapportOf(scroller: HTMLElement): Span {
  const rect = scroller.getBoundingClientRect();
  const style = getComputedStyle(scroller);
  const padTop = Math.max(px(style.scrollPaddingTop), px(style.paddingTop));
  const padBottom = Number.parseFloat(style.scrollPaddingBottom);
  return {
    top: rect.top + padTop,
    bottom:
      Math.min(rect.bottom, window.innerHeight) -
      (Number.isFinite(padBottom) ? padBottom : 0),
  };
}

/**
 * How much of `scroller`'s snapport bottom the pane's floating composer dock
 * covers: the channel dock for the timeline, the reply dock in a thread
 * panel. A composer inside that dock never covers its own scroller.
 */
export function dockCoverage(scroller: HTMLElement, snapportBottom: number) {
  const selector = scroller.closest('[data-testid="message-thread-panel"]')
    ? '[data-testid="thread-composer-overlay"]'
    : '[data-testid="channel-composer-overlay"]';
  // The dock of this scroller's own pane: the nearest ancestor holding one.
  let dock: Element | null = null;
  for (
    let node = scroller.parentElement;
    node && !dock;
    node = node.parentElement
  )
    dock = node.querySelector(selector);
  if (!dock || dock.contains(scroller)) return 0;
  const rect = dock.getBoundingClientRect();
  if (rect.height === 0) return 0;
  return Math.max(0, snapportBottom - rect.top);
}

/**
 * Bead buzz-lanes-ec2: scroll `element` into view in its conversation
 * scroller so it, and `target` above it when they share the scroller, clear
 * the header (scroll padding) and the composer dock. Returns false when
 * nothing needed to move.
 */
export function revealReply(
  element: HTMLElement,
  target: HTMLElement | null,
  behavior: ScrollBehavior,
): boolean {
  const scroller = element.closest<HTMLElement>(
    "[data-buzz-conversation-scroll]",
  );
  if (!scroller) return false;
  const snapport = snapportOf(scroller);
  const rect = element.getBoundingClientRect();
  const sameScroller =
    target && target !== element && scroller.contains(target) ? target : null;
  const margins = replyRevealMargins(
    rect,
    sameScroller?.getBoundingClientRect() ?? null,
    snapport,
    dockCoverage(scroller, snapport.bottom),
  );
  if (isRevealed(rect, margins, snapport)) return false;
  // The scroll that follows is a deliberate reveal: the timeline's reading
  // anchor adopts it instead of correcting it back.
  markReplyReveal(scroller);
  const { scrollMarginTop, scrollMarginBottom } = element.style;
  element.style.scrollMarginTop = `${margins.top + missingTopScrollPadding(scroller)}px`;
  element.style.scrollMarginBottom = `${margins.bottom}px`;
  element.scrollIntoView({ block: "nearest", inline: "nearest", behavior });
  element.style.scrollMarginTop = scrollMarginTop;
  element.style.scrollMarginBottom = scrollMarginBottom;
  return true;
}
