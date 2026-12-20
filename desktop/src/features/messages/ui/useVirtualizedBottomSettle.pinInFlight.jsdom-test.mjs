import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// Lane d121x smk-diag (smoke.spec :1045 on 12.1c, 3/8): after the reader
// wheels away from the live end (the hook retires its bottom intent), the
// timeline jumped back to the bottom 15-154 ms later. The writer was virtua
// 0.49.3's imperative-scroll scheduler (core/scroller.ts
// createScrollScheduler): for scrollToIndex it re-applies the same target on
// every item measurement until 150 ms pass without one, and only a newly
// scheduled scroll cancels it; the reader's input does not. The hook's own
// pin (scrollToIndex(last, end)) was still in flight, the reader's jump
// mounted unmeasured rows, and their measurement re-applied the pin.

const CLIENT = 631;
const HEIGHT = 1150; // live end at scrollTop 519

function Harness({ hostRef, listRef, itemsLengthRef, apiRef }) {
  apiRef.current = useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

/**
 * The scheduler behaviour that matters here: the latest scheduled scroll
 * keeps its target and re-applies it on an item measurement; scheduling a
 * new scroll replaces (cancels) the previous one.
 */
function fakeVirtua(scroller) {
  let pending = null;
  const schedule = (target) => {
    pending = target;
    scroller.scrollTop = target();
  };
  return {
    handle: {
      get scrollSize() {
        return scroller.scrollHeight;
      },
      viewportSize: CLIENT,
      get scrollOffset() {
        return scroller.scrollTop;
      },
      scrollToIndex: () => schedule(() => HEIGHT - CLIENT),
      scrollTo: (offset) => schedule(() => offset),
    },
    itemMeasured: () => {
      if (pending) scroller.scrollTop = pending();
    },
  };
}

async function mount() {
  const saved = {
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame,
    ro: globalThis.ResizeObserver,
  };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  const host = document.createElement("div");
  host.innerHTML = `
    <div data-buzz-conversation-scroll="true">
      <div><article data-message-id="a"></article></div>
    </div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  let scrollTop = 0;
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: CLIENT },
    scrollHeight: { configurable: true, value: HEIGHT },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value) => {
        scrollTop = Math.max(0, Math.min(HEIGHT - CLIENT, value));
      },
    },
  });
  scroller.getBoundingClientRect = () => ({ top: 80, bottom: 80 + CLIENT });
  host.querySelector("article").getBoundingClientRect = () => ({
    top: 80 + 600 - scrollTop,
    bottom: 80 + 700 - scrollTop,
  });
  const virtua = fakeVirtua(scroller);
  const apiRef = { current: null };
  const reactRoot = createRoot(document.createElement("div"));
  await act(async () => {
    reactRoot.render(
      React.createElement(Harness, {
        hostRef: { current: host },
        listRef: { current: virtua.handle },
        itemsLengthRef: { current: 10 },
        apiRef,
      }),
    );
  });
  // The reader wheels away and the timeline lands at the top (as smoke
  // :1045 does: wheel, then the position, then its scroll event).
  const readerScrollsToTop = () => {
    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
  };
  const cleanup = async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.cancelAnimationFrame = saved.caf;
    globalThis.ResizeObserver = saved.ro;
  };
  return { apiRef, cleanup, readerScrollsToTop, scroller, virtua };
}

test("a pin still in flight does not pull the reader back after they scroll away", async () => {
  const { apiRef, cleanup, readerScrollsToTop, scroller, virtua } =
    await mount();
  try {
    apiRef.current.settle(); // own send: pin to the live end
    assert.equal(scroller.scrollTop, HEIGHT - CLIENT, "pinned");
    readerScrollsToTop();
    // The rows the reader jumped to measure while the pin is still pending.
    virtua.itemMeasured();
    assert.equal(scroller.scrollTop, 0, "the reader's position holds");
  } finally {
    await cleanup();
  }
});

test("without a recent pin, the reader's scroll schedules nothing", async () => {
  const { cleanup, readerScrollsToTop, scroller, virtua } = await mount();
  const scheduled = [];
  const scrollTo = virtua.handle.scrollTo;
  virtua.handle.scrollTo = (offset) => {
    scheduled.push(offset);
    scrollTo(offset);
  };
  try {
    scroller.scrollTop = 300;
    readerScrollsToTop();
    assert.deepEqual(scheduled, []);
    assert.equal(scroller.scrollTop, 0);
  } finally {
    await cleanup();
  }
});

test("the in-flight pin is released once, not on every later reader scroll", async () => {
  const { apiRef, cleanup, readerScrollsToTop, scroller, virtua } =
    await mount();
  const scheduled = [];
  const scrollTo = virtua.handle.scrollTo;
  virtua.handle.scrollTo = (offset) => {
    scheduled.push(offset);
    scrollTo(offset);
  };
  try {
    apiRef.current.settle();
    readerScrollsToTop();
    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }));
    scroller.scrollTop = 120;
    scroller.dispatchEvent(new Event("scroll"));
    assert.deepEqual(scheduled, [0], "one release, at the reader's offset");
    assert.equal(scroller.scrollTop, 120);
  } finally {
    await cleanup();
  }
});

// Review REVIEW-121D-SMK-OPT1-SONNET (4): outside the in-flight window the
// pin has finished; superseding it would only hold the reader's offset.
test("a reader scroll after the in-flight window schedules nothing", async () => {
  const { apiRef, cleanup, readerScrollsToTop, scroller, virtua } =
    await mount();
  const scheduled = [];
  const scrollTo = virtua.handle.scrollTo;
  virtua.handle.scrollTo = (offset) => {
    scheduled.push(offset);
    scrollTo(offset);
  };
  try {
    apiRef.current.settle();
    await new Promise((resolve) => setTimeout(resolve, 300));
    readerScrollsToTop();
    assert.deepEqual(scheduled, []);
    assert.equal(scroller.scrollTop, 0);
  } finally {
    await cleanup();
  }
});

// Review (1): a reader flag left pending by input that scrolled nothing (a
// wheel at a boundary, PageDown at the bottom) must not let a later pin's
// own scroll event cancel that pin partway.
test("a stale reader flag does not cancel a later pin partway", async () => {
  const { apiRef, cleanup, scroller, virtua } = await mount();
  const scheduled = [];
  const scrollTo = virtua.handle.scrollTo;
  virtua.handle.scrollTo = (offset) => {
    scheduled.push(offset);
    scrollTo(offset);
  };
  try {
    // A wheel that scrolls nothing leaves the reader flag pending.
    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }));
    apiRef.current.settle(); // own send: pin to the live end
    // virtua lands the pin over frames: its first scroll event comes partway.
    scroller.scrollTop = 300;
    scroller.dispatchEvent(new Event("scroll"));
    virtua.itemMeasured();
    assert.deepEqual(scheduled, [], "the pin is not superseded");
    assert.equal(scroller.scrollTop, HEIGHT - CLIENT, "the pin lands");
  } finally {
    await cleanup();
  }
});
