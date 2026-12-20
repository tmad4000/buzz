import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// Bead buzz-lanes-uqe, extension (12.1). Lane recorder d121c (uqe-diag1434 on
// b2700ea72): after uqe let the first unheld scroll leave the live tail,
// target.hover() made the hovered row the reading anchor. Each of
// Playwright's alignment scrolls (691 -> 399/649/899...) exposed unmeasured
// rows, so a ResizeObserver flagged a layout change in that frame, g1d
// classed the scroll as layout compensation, did not adopt it, and the
// anchor restore snapped it back within ~5 ms (37 such writes in a failing
// run; the hover-only Reply was never clicked). True compensation moves
// scrollTop with the content growth; a scroll that merely exposed new rows
// moves by an unrelated amount.

const CLIENT = 631;
const VIEW_TOP = 80;

function Harness({ hostRef, listRef, itemsLengthRef }) {
  useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

async function mountHovered() {
  const frames = [];
  const observers = [];
  const saved = {
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame,
    ro: globalThis.ResizeObserver,
  };
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe() {}
    disconnect() {}
  };
  const host = document.createElement("div");
  host.innerHTML = `
    <div data-buzz-conversation-scroll="true">
      <div>
        <article data-message-id="above"></article>
        <article data-message-id="target"><button data-testid="reply">Reply</button></article>
      </div>
    </div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  // Content geometry: the target row sits at content y = targetY.
  const geometry = { height: 3000, targetY: 1500 };
  let scrollTop = 1000;
  const writes = [];
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: CLIENT },
    scrollHeight: { configurable: true, get: () => geometry.height },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value) => {
        const next = Math.max(0, Math.min(geometry.height - CLIENT, value));
        if (next !== scrollTop) writes.push(`${scrollTop}->${next}`);
        scrollTop = next;
      },
    },
  });
  scroller.getBoundingClientRect = () => ({
    top: VIEW_TOP,
    bottom: VIEW_TOP + CLIENT,
  });
  const target = host.querySelector('[data-message-id="target"]');
  const rowRect = () => {
    const top = VIEW_TOP + geometry.targetY - scrollTop;
    return { top, bottom: top + 120 };
  };
  target.getBoundingClientRect = rowRect;
  target.querySelector("button").getBoundingClientRect = rowRect;
  host.querySelector('[data-message-id="above"]').getBoundingClientRect =
    () => ({ top: -2000, bottom: -1000 });
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(
      React.createElement(Harness, {
        hostRef: { current: host },
        listRef: {
          current: {
            scrollSize: 3000,
            viewportSize: CLIENT,
            scrollOffset: 1000,
            scrollToIndex: () => writes.push("pin"),
          },
        },
        itemsLengthRef: { current: 2 },
      }),
    );
  });
  const flush = async () => {
    for (let round = 0; round < 4; round++) {
      await Promise.resolve();
      for (const callback of frames.splice(0)) callback(performance.now());
    }
  };
  // The reader hovers the target row: it becomes the reading anchor.
  target
    .querySelector("button")
    .dispatchEvent(new Event("pointermove", { bubbles: true }));
  await flush();
  writes.length = 0;
  // Rows measured this frame (content height changes), then a scroll event
  // in the same frame (the flag is still set), then the frame's callbacks.
  const resizeThenScroll = async ({ heightDelta, rowShift, newScrollTop }) => {
    geometry.height += heightDelta;
    geometry.targetY += rowShift;
    for (const observer of observers) observer.callback([]);
    scrollTop = newScrollTop; // the browser moved it (not a hook write)
    scroller.dispatchEvent(new Event("scroll"));
    await flush();
  };
  const cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.cancelAnimationFrame = saved.caf;
    globalThis.ResizeObserver = saved.ro;
  };
  return { cleanup, resizeThenScroll, scroller, writes };
}

test("an external scroll that exposes new rows is adopted, not restored to the hovered anchor", async () => {
  const { cleanup, resizeThenScroll, scroller, writes } = await mountHovered();
  try {
    // Playwright's alignment scroll up 300 px; the newly visible rows above
    // measure 40 px taller than estimated in that frame (below the viewport
    // top, so the target does not move in content).
    await resizeThenScroll({ heightDelta: 40, rowShift: 0, newScrollTop: 700 });
    assert.deepEqual(writes, [], "no snap-back write");
    assert.equal(scroller.scrollTop, 700);
  } finally {
    await cleanup();
  }
});

test("genuine compensation, even imperfect, is still corrected to the anchor", async () => {
  const { cleanup, resizeThenScroll, scroller } = await mountHovered();
  try {
    // An image above the viewport grew by 50 px; virtua compensated only
    // 40 px (estimate vs measure). The anchor restore must still fix the
    // remaining 10 px, so this must NOT be adopted.
    await resizeThenScroll({
      heightDelta: 50,
      rowShift: 50,
      newScrollTop: 1040,
    });
    assert.equal(scroller.scrollTop, 1050, "the hovered row is back in place");
  } finally {
    await cleanup();
  }
});

// Review REVIEW-121-UQE2-SONNET M1: virtua compensates only for rows above
// the anchor, so the frame's TOTAL content change can mislead. Here rows
// above grow 60 px and rows below shrink 40 px (total +20); virtua shifts
// +50 (an imperfect estimate), leaving the held row 10 px off. That is still
// compensation: the restore must fix the 10 px, not adopt the drift.
test("mixed growth above and shrink below is still compensation for the held row", async () => {
  const { cleanup, resizeThenScroll, scroller } = await mountHovered();
  try {
    await resizeThenScroll({
      heightDelta: 20,
      rowShift: 60,
      newScrollTop: 1050,
    });
    assert.equal(scroller.scrollTop, 1060, "the held row is back in place");
  } finally {
    await cleanup();
  }
});

// Review M2: within one frame the content ResizeObserver can run after the
// scroll event, so no content change is known yet at the scroll. An
// external scroll that moves the held row with it must still be adopted.
test("an external scroll before the content change is known is still adopted", async () => {
  const { cleanup, resizeThenScroll, scroller, writes } = await mountHovered();
  try {
    await resizeThenScroll({ heightDelta: 0, rowShift: 0, newScrollTop: 700 });
    assert.deepEqual(writes, [], "no snap-back write");
    assert.equal(scroller.scrollTop, 700);
  } finally {
    await cleanup();
  }
});
