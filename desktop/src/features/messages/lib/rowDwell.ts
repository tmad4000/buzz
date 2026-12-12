/** Continuous display required before a row counts as seen. */
export const ROW_DWELL_MS = 1_000;
const MIN_RATIO = 0.5;
const TALL_ROW_PX = 96;

const THRESHOLDS = Array.from({ length: 21 }, (_, index) => index / 20);

type RowDwellOptions = {
  /** Nearest scrolling ancestor; null means the viewport. */
  root: Element | null;
  canRead: () => boolean;
  onSeen: (node: Element) => void;
};

function isDisplayed(entry: IntersectionObserverEntry): boolean {
  return (
    entry.isIntersecting &&
    (entry.intersectionRatio >= MIN_RATIO ||
      entry.intersectionRect.height >= TALL_ROW_PX)
  );
}

export function closestScroller(node: Element): Element | null {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return null;
}

/** The composer floats over the timeline, so rows behind it are not displayed. */
export function coveredBottomPx(root: Element | null): number {
  if (!root) return 0;
  const value = getComputedStyle(root).getPropertyValue(
    "--composer-overlay-height",
  );
  const size = Number.parseFloat(value);
  if (!Number.isFinite(size) || size <= 0) return 0;
  return Math.ceil(value.trim().endsWith("rem") ? size * 16 : size);
}

/**
 * Report a row once at least half of it (or 96 px of a tall one) has been
 * displayed without interruption for a second. Disconnecting, which callers do
 * on blur and when the view loses focus, cancels every running clock.
 */
export function observeRowDwell(
  nodes: Iterable<Element>,
  { root, canRead, onSeen }: RowDwellOptions,
): () => void {
  const clocks = new Map<Element, ReturnType<typeof setTimeout>>();
  const stop = (node: Element) => {
    clearTimeout(clocks.get(node));
    clocks.delete(node);
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const node = entry.target;
        if (!isDisplayed(entry)) {
          stop(node);
          continue;
        }
        if (clocks.has(node)) continue;
        clocks.set(
          node,
          setTimeout(() => {
            clocks.delete(node);
            if (
              !node.isConnected ||
              node.getClientRects().length === 0 ||
              !canRead()
            )
              return;
            observer.unobserve(node);
            onSeen(node);
          }, ROW_DWELL_MS),
        );
      }
    },
    {
      root,
      rootMargin: `0px 0px -${coveredBottomPx(root)}px 0px`,
      threshold: THRESHOLDS,
    },
  );
  for (const node of nodes) observer.observe(node);
  return () => {
    observer.disconnect();
    for (const clock of clocks.values()) clearTimeout(clock);
    clocks.clear();
  };
}
