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

/**
 * 12.3 hotfix (Jacob 2026-12-23: "when I'm typing in a reply to the
 * bottommost message, it totally jumps off screen"; lane d123r: 12.0, 12.1
 * and 12.2 all reproduce once the reader is off the live bottom). While the
 * reader types in an inline reply composer, the reading anchor holds the
 * focused editor's top, so each new line grows the composer downward under
 * the floating composer dock. The browser does not reveal the caret there:
 * the dock overlays the scroller, so the caret still counts as in view. Keep
 * the caret inside the visible band, below the header inset and above the
 * dock, moving the timeline only as far as needed. Returns whether it moved.
 */
export function keepFocusedInlineCaretVisible(
  scroller: HTMLElement,
  margin = 8,
): boolean {
  const doc = scroller.ownerDocument;
  const editor = doc.activeElement;
  if (
    !(editor instanceof HTMLElement) ||
    !editor.isContentEditable ||
    !scroller.contains(editor) ||
    !editor.closest("[data-testid='inline-thread']")
  )
    return false;
  const caret = focusedCaretBox(doc, editor);
  if (!caret) return false;
  const snapport = snapportOf(scroller);
  const top = snapport.top + margin;
  const bottom =
    snapport.bottom - dockCoverage(scroller, snapport.bottom) - margin;
  if (bottom <= top) return false;
  // Keep the composer's Send in view with the caret when both fit (review
  // REVIEW-123-HOTFIX-SONNET (4)); the caret wins when they do not.
  const send = editor
    .closest("[data-testid='message-composer']")
    ?.querySelector("[data-testid='send-message']")
    ?.getBoundingClientRect();
  const lowest =
    send &&
    send.height > 0 &&
    Math.max(caret.bottom, send.bottom) - caret.top <= bottom - top
      ? Math.max(caret.bottom, send.bottom)
      : caret.bottom;
  const delta =
    lowest > bottom ? lowest - bottom : caret.top < top ? caret.top - top : 0;
  if (Math.abs(delta) <= 0.5) return false;
  const before = scroller.scrollTop;
  scroller.scrollTop = before + delta;
  return scroller.scrollTop !== before;
}

/**
 * The caret's own line box at the selection's FOCUS end (where a Shift+Arrow
 * selection moves; review (5)), clipped to what the composer shows (the
 * editor and its max-height scroller, message-input-scroll). An empty line gives a collapsed range no box:
 * use the line element at the caret, never the editor's last line (review
 * (3)); if there is none, skip.
 */
function focusedCaretBox(
  doc: Document,
  editor: HTMLElement,
): { top: number; bottom: number } | null {
  const selection = doc.getSelection?.();
  const node = selection?.focusNode;
  if (!selection || !node || !editor.contains(node)) return null;
  let box: { top: number; bottom: number; height: number } | null = null;
  if (typeof doc.createRange === "function") {
    const range = doc.createRange();
    range.setStart(node, selection.focusOffset);
    range.collapse(true);
    const rects =
      typeof range.getClientRects === "function"
        ? range.getClientRects()
        : null;
    if (rects && rects.length > 0 && rects[0].height > 0) box = rects[0];
  }
  if (!box) {
    let line: Element | null =
      node instanceof Element
        ? ((node.childNodes[selection.focusOffset] as Element | undefined) ??
          node)
        : node.parentElement;
    if (line && !(line instanceof Element)) line = node.parentElement;
    if (line?.tagName === "BR") line = line.parentElement;
    if (!line || line === editor || !editor.contains(line)) return null;
    const rect = line.getBoundingClientRect();
    if (rect.height <= 0) return null;
    box = rect;
  }
  // Clip to what the composer actually shows: the editor sits inside its own
  // max-height scroller (message-input-scroll), so a hard-break paragraph's
  // box can include lines scrolled out of view there (review r2, MUST).
  const visible = editor.getBoundingClientRect();
  const clip =
    editor
      .closest("[data-testid='message-input-scroll']")
      ?.getBoundingClientRect() ?? visible;
  const top = Math.max(box.top, visible.top, clip.top);
  const bottom = Math.min(box.bottom, visible.bottom, clip.bottom);
  return bottom > top ? { top, bottom } : null;
}
