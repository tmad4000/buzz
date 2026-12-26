import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// Bead buzz-lanes-uqe (12.1 stack). Lane recorder d121r (diag-1628 on
// b1095239a), 3/16 failing, all hovered: scrollIntoView of the root's Reply
// moved the timeline 1897 -> 882, then 18-37 ms later the reading-anchor
// restore (restoreVirtualizedReadingAnchor, 'e.scrollTop += r') wrote
// 882 -> 1897, reverting the reveal to the hovered row's pre-reveal offset.
// In one run the restore fired BEFORE the reveal's scroll event was even
// dispatched, so adoption (which runs on the scroll event) never saw it. The
// anchor was not unknown: it was STALE. So the restore itself must tell an
// external move that carried the held row (adopt) from genuine layout drift
// (restore).

const CLIENT = 631;
const VIEW_TOP = 80;
const HEADER_INSET = 83; // the scroller's top padding: the floating header
const REVEALED_AT = 882; // scrollTop that lands the root's Reply at the top

function Harness({ hostRef, listRef, itemsLengthRef }) {
  useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

async function mountHovered(startScrollTop) {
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
    <div data-buzz-conversation-scroll="true" style="padding-top: ${HEADER_INSET}px">
      <div>
        <article data-message-id="root"><button data-testid="root-reply">Reply</button></article>
        <article data-message-id="held"><button data-testid="reply">Reply</button></article>
      </div>
    </div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  // 1897 is the LIVE BOTTOM, as in the lane trace (dist 0, header scroll
  // padding off); other starts leave room below.
  const geometry = {
    height: startScrollTop === 1897 ? 1897 + CLIENT : 3000,
    heldY: startScrollTop + 300,
  };
  let scrollTop = startScrollTop;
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
  const held = host.querySelector('[data-message-id="held"]');
  const rowRect = () => {
    const top = VIEW_TOP + geometry.heldY - scrollTop;
    return { top, bottom: top + 120 };
  };
  held.getBoundingClientRect = rowRect;
  held.querySelector("button").getBoundingClientRect = rowRect;
  // The root's Reply: at scrollTop REVEALED_AT its top sits exactly at the
  // scroller top, as scrollIntoView({ block: "nearest" }) leaves it.
  const root = host.querySelector('[data-message-id="root"]');
  root.getBoundingClientRect = () => ({ top: -5000, bottom: -4000 });
  root.querySelector("button").getBoundingClientRect = () => {
    const top = VIEW_TOP + REVEALED_AT - scrollTop;
    return { top, bottom: top + 32 };
  };
  const reactRoot = createRoot(document.createElement("div"));
  await act(async () => {
    reactRoot.render(
      React.createElement(Harness, {
        hostRef: { current: host },
        listRef: {
          current: {
            scrollSize: 3000,
            viewportSize: CLIENT,
            scrollOffset: startScrollTop,
            scrollToIndex: () => writes.push("pin"),
          },
        },
        itemsLengthRef: { current: 1 },
      }),
    );
  });
  const flush = async () => {
    for (let round = 0; round < 4; round++) {
      await Promise.resolve();
      for (const callback of frames.splice(0)) callback(performance.now());
    }
  };
  // The reader hovers the held row: it becomes the reading anchor.
  held
    .querySelector("button")
    .dispatchEvent(new Event("pointermove", { bubbles: true }));
  await flush();
  writes.length = 0;
  // A correction runs (a ResizeObserver frame), with NO scroll event.
  const correctionWithoutScrollEvent = async () => {
    for (const observer of observers) observer.callback([]);
    await flush();
  };
  // The browser's scroll event for a position already applied, landing in a
  // frame where rows also measured (the review's case).
  const lateScrollEventInLayoutFrame = async () => {
    for (const observer of observers) observer.callback([]);
    scroller.dispatchEvent(new Event("scroll"));
    await flush();
  };
  const scrollEventNow = async () => {
    scroller.dispatchEvent(new Event("scroll"));
    await flush();
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
  const cleanup = async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.cancelAnimationFrame = saved.caf;
    globalThis.ResizeObserver = saved.ro;
  };
  return {
    cleanup,
    correctionWithoutScrollEvent,
    lateScrollEventInLayoutFrame,
    scrollEventNow,
    settle,
    geometry,
    moveWithoutEvent: (top) => {
      scrollTop = top; // the browser moved it; its scroll event is not out yet
    },
    scroller,
    writes,
  };
}

test("a correction before the reveal's scroll event adopts the move instead of restoring the stale anchor", async () => {
  const {
    cleanup,
    correctionWithoutScrollEvent,
    moveWithoutEvent,
    scroller,
    writes,
  } = await mountHovered(1897);
  try {
    moveWithoutEvent(882); // scrollIntoView of a control far above: -1015
    await correctionWithoutScrollEvent();
    assert.deepEqual(writes, [], "no restore write back to the bottom");
    assert.equal(scroller.scrollTop, 882);
  } finally {
    await cleanup();
  }
});

test("genuine layout drift with no scroll movement is still restored", async () => {
  const { cleanup, correctionWithoutScrollEvent, geometry, scroller } =
    await mountHovered(1000);
  try {
    geometry.heldY += 40; // content above the held row grew; nothing scrolled
    await correctionWithoutScrollEvent();
    assert.equal(scroller.scrollTop, 1040, "the held row is back in place");
  } finally {
    await cleanup();
  }
});

// Review REVIEW-121-RESTORE-SONNET (medium): when the restore-time recapture
// runs BEFORE the reveal's scroll event (the d121r trace ordering), only
// adoption used to arm the 2q6 header correction, and the late scroll event
// then reads as compensation (drift 0 after the recapture): the revealed
// control stayed under the header.
test("trace ordering: recapture first, then the 2q6 header correction still clears the header", async () => {
  const {
    cleanup,
    correctionWithoutScrollEvent,
    lateScrollEventInLayoutFrame,
    moveWithoutEvent,
    scroller,
    settle,
  } = await mountHovered(1897);
  try {
    moveWithoutEvent(REVEALED_AT); // the reveal, its scroll event not out yet
    await correctionWithoutScrollEvent(); // the restore-time recapture
    assert.equal(scroller.scrollTop, REVEALED_AT, "not reverted");
    await lateScrollEventInLayoutFrame();
    await settle();
    assert.equal(
      scroller.scrollTop,
      REVEALED_AT - HEADER_INSET,
      "the revealed Reply is moved below the header",
    );
  } finally {
    await cleanup();
  }
});

test("scroll event first: adopted, and the header correction applies", async () => {
  const { cleanup, moveWithoutEvent, scrollEventNow, scroller, settle } =
    await mountHovered(1897);
  try {
    moveWithoutEvent(REVEALED_AT);
    await scrollEventNow();
    await settle();
    assert.equal(scroller.scrollTop, REVEALED_AT - HEADER_INSET);
  } finally {
    await cleanup();
  }
});

test("compensation with scrollTop moved but the row held is not re-captured or moved", async () => {
  const {
    cleanup,
    correctionWithoutScrollEvent,
    geometry,
    moveWithoutEvent,
    scroller,
    writes,
  } = await mountHovered(1000);
  try {
    // Content above grew 40 px and virtua shifted by the same 40 px: the
    // held row did not move on screen.
    geometry.heldY += 40;
    moveWithoutEvent(1040);
    await correctionWithoutScrollEvent();
    assert.deepEqual(writes, [], "nothing to correct");
    assert.equal(scroller.scrollTop, 1040);
    // ...and a later drift is still measured from there.
    geometry.heldY += 25;
    await correctionWithoutScrollEvent();
    assert.equal(scroller.scrollTop, 1065, "genuine drift still restored");
  } finally {
    await cleanup();
  }
});

test("a late prepend scroll keeps the original reading row through remeasurement", async () => {
  const {
    cleanup,
    correctionWithoutScrollEvent,
    geometry,
    moveWithoutEvent,
    scrollEventNow,
    scroller,
  } = await mountHovered(1000);
  try {
    // Leave the pointer outside. The first visible message owns the position.
    scroller.dispatchEvent(new Event("pointerleave"));
    geometry.heldY += 400;
    moveWithoutEvent(1400);
    const older = scroller.querySelector('[data-message-id="root"]');
    older.getBoundingClientRect = () => {
      const top = VIEW_TOP + 1391 - scroller.scrollTop;
      return { top, bottom: top + 48 };
    };
    await correctionWithoutScrollEvent();
    await scrollEventNow();
    // The estimate put a new row 9px above the viewport. A second pass
    // changes the space between that row and the original message by 96px.
    geometry.heldY += 96;
    await correctionWithoutScrollEvent();
    assert.equal(scroller.scrollTop, 1496);
    // A subsequent independent scroll must still move the viewport.
    moveWithoutEvent(1200);
    await scrollEventNow();
    await correctionWithoutScrollEvent();
    assert.equal(scroller.scrollTop, 1200);
  } finally {
    await cleanup();
  }
});

test("an external jump retires the offscreen anchor before a visible row grows", async () => {
  const {
    cleanup,
    correctionWithoutScrollEvent,
    geometry,
    moveWithoutEvent,
    scrollEventNow,
    scroller,
  } = await mountHovered(1500);
  try {
    scroller.dispatchEvent(new Event("pointerleave"));
    // Anchor = held (content y 1800). A second row sits at y 720, visible after the jump.
    const older = scroller.querySelector('[data-message-id="root"]');
    older.getBoundingClientRect = () => {
      const top = VIEW_TOP + 720 - scroller.scrollTop;
      return { top, bottom: top + 200 };
    };
    moveWithoutEvent(700); // scrollIntoView by something else: held is now 1100px down, off screen (view 631)
    await correctionWithoutScrollEvent(); // a commit/resize lands before the scroll event
    await scrollEventNow();
    geometry.heldY += 96; // the visible row's image loads: everything below it moves down
    await correctionWithoutScrollEvent();
    assert.equal(scroller.scrollTop, 700);
  } finally {
    await cleanup();
  }
});
