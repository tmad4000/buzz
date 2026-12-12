import { coveredBottomPx } from "../lib/rowDwell";

type Span = { top: number; bottom: number };

/**
 * Scroll needed to bring `target` inside `visible`, or 0 when it already is.
 * A target taller than the visible span aligns its top edge.
 */
export function revealDelta(target: Span, visible: Span): number {
  if (target.bottom - target.top > visible.bottom - visible.top)
    return target.top - visible.top;
  if (target.bottom > visible.bottom) return target.bottom - visible.bottom;
  if (target.top < visible.top) return target.top - visible.top;
  return 0;
}

/** Keyboard focus only; older WebKit without :focus-visible keeps native focus. */
export function isKeyboardFocus(target: Element): boolean {
  try {
    return target.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * Bead buzz-lanes-wi8: the channel header chrome (the scroller's top padding)
 * and the composer overlay (its published height) float over the timeline.
 * Native focus scrolling treats a control under either as visible, so move
 * the scroller just enough to uncover it. Returns whether it scrolled.
 */
export function revealFocusedControl(
  scroller: HTMLElement,
  target: HTMLElement,
): boolean {
  const view = scroller.getBoundingClientRect();
  const paddingTop = Number.parseFloat(getComputedStyle(scroller).paddingTop);
  const delta = revealDelta(target.getBoundingClientRect(), {
    top: view.top + (Number.isFinite(paddingTop) ? paddingTop : 0),
    bottom: view.bottom - coveredBottomPx(scroller),
  });
  if (delta === 0) return false;
  const before = scroller.scrollTop;
  scroller.scrollTop += delta;
  return scroller.scrollTop !== before;
}
