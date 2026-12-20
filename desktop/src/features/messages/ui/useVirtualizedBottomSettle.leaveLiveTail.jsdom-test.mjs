import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// Bead buzz-lanes-uqe (12.1). inline-threads "Reply reveals and focuses an
// off-screen composer" was HEAD-ONLY red on the 12.0 fallback f268aa306
// (9/16 vs the 11.9 base 16/16). Lane recorder diag-1434: the timeline was
// pinned to its live bottom (bottom intent), and nobody held a row yet.
// Playwright's scroll to an early reply (st 1945 -> 691/399/982) was an
// external scroll. g1d adopts those only while a row is held, so bottom
// intent stayed set, and as soon as the newly visible rows measured, the
// ResizeObserver correction pinned the timeline back to the bottom: 54
// scrolls in 30 s and the click never landed. The same happens to any
// unheld programmatic scroll away from the live tail (scrollIntoView,
// find-in-page). Leaving the bottom band like that should leave the live
// tail, the way a wheel does.

const CLIENT = 631;
const HEIGHT = 1631;
const MAX = HEIGHT - CLIENT; // 1000

function Harness({ apiRef, hostRef, listRef, itemsLengthRef, onIntent }) {
  apiRef.current = useVirtualizedBottomSettle(
    hostRef,
    listRef,
    itemsLengthRef,
    onIntent,
  );
  return null;
}

async function mountPinned() {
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
        <article data-message-id="early"><button>Reply</button></article>
        <article data-message-id="late"></article>
      </div>
    </div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  let height = HEIGHT;
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: CLIENT },
    scrollHeight: { configurable: true, get: () => height },
  });
  scroller.scrollTop = MAX; // the live bottom
  scroller.getBoundingClientRect = () => ({ top: 80, bottom: 711 });
  for (const element of scroller.querySelectorAll("*"))
    element.getBoundingClientRect = () => ({ top: 300, bottom: 400 });
  const pins = [];
  const intents = [];
  const refs = {
    api: { current: null },
    host: { current: host },
    itemsLength: { current: 2 },
    list: {
      current: {
        get scrollSize() {
          return height;
        },
        get viewportSize() {
          return CLIENT;
        },
        get scrollOffset() {
          return scroller.scrollTop;
        },
        // Like virtua: sets the position now; the browser's scroll event for
        // it arrives later (the tests dispatch it).
        scrollToIndex(index, options) {
          pins.push({ index, options });
          scroller.scrollTop = height - CLIENT;
        },
      },
    },
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(
      React.createElement(Harness, {
        apiRef: refs.api,
        hostRef: refs.host,
        listRef: refs.list,
        itemsLengthRef: refs.itemsLength,
        onIntent: (atBottom) => intents.push(atBottom),
      }),
    );
  });
  const flush = async () => {
    for (let round = 0; round < 4; round++) {
      await Promise.resolve();
      for (const callback of frames.splice(0)) callback(performance.now());
    }
  };
  // The newly visible rows measure: the observer that watches the content.
  const rowsMeasure = async () => {
    for (const observer of observers) observer.callback([]);
    await flush();
  };
  // An external scroll as the browser reports it: position, then the event.
  const externalScroll = async (top) => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event("scroll"));
    await flush();
  };
  refs.api.current.settle(); // bottom intent, as after opening the channel
  await flush();
  pins.length = 0;
  intents.length = 0;
  const cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.cancelAnimationFrame = saved.caf;
    globalThis.ResizeObserver = saved.ro;
  };
  // Resize and a scroll in the SAME frame: layout compensation.
  const resizeWithScroll = async (top) => {
    for (const observer of observers) observer.callback([]);
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event("scroll"));
    await flush();
  };
  const setHeight = (next) => {
    height = next;
  };
  const scrollEvent = async () => {
    scroller.dispatchEvent(new Event("scroll"));
    await flush();
  };
  return {
    api: refs.api,
    cleanup,
    externalScroll,
    intents,
    pins,
    scrollEvent,
    setHeight,
    resizeWithScroll,
    rowsMeasure,
    scroller,
  };
}

test("an unheld external scroll that leaves the bottom band leaves the live tail", async () => {
  const { api, cleanup, externalScroll, intents, pins, rowsMeasure, scroller } =
    await mountPinned();
  try {
    await externalScroll(400); // 600 px above the bottom: an early reply
    assert.deepEqual(intents, [false], "reported: no longer at the bottom");
    assert.equal(api.current.isBottomPinned(), false, "bottom intent off");
    await rowsMeasure();
    assert.deepEqual(pins, [], "no pin back to the bottom");
    assert.equal(scroller.scrollTop, 400, "the revealed position stays");
    await rowsMeasure();
    assert.equal(scroller.scrollTop, 400, "and keeps staying");
  } finally {
    await cleanup();
  }
});

test("an external nudge inside the 32 px band keeps the live tail", async () => {
  const { cleanup, externalScroll, pins, rowsMeasure, scroller } =
    await mountPinned();
  try {
    await externalScroll(MAX - 10);
    await rowsMeasure();
    assert.equal(pins.length, 1, "still pinned: re-pins to the bottom");
    assert.equal(scroller.scrollTop, MAX);
  } finally {
    await cleanup();
  }
});

test("a scroll in a layout-change frame is compensation, not the reader leaving", async () => {
  const { cleanup, pins, resizeWithScroll, scroller } = await mountPinned();
  try {
    // Content changed size and the scroll position moved in that same frame:
    // compensation, so the live tail must re-pin, as before.
    await resizeWithScroll(400);
    assert.ok(pins.length >= 1, "re-pinned to the bottom");
    assert.equal(scroller.scrollTop, MAX);
  } finally {
    await cleanup();
  }
});

// Review REVIEW-121-UQE-SONNET, M1: the hook's own pin must never read as
// the reader leaving. If content grows by more than 32 px between a pin and
// that pin's scroll event (before the ResizeObserver fires), the event finds
// the timeline far from the new bottom; without marking the pin as the
// hook's own correction, following would stop.
test("the hook's own pin, with growth before its scroll event, keeps following the live tail", async () => {
  const { api, cleanup, pins, rowsMeasure, scrollEvent, scroller, setHeight } =
    await mountPinned();
  try {
    setHeight(HEIGHT + 100); // a new message
    await rowsMeasure(); // the correction pins: scrollTop -> 1100
    assert.equal(pins.length, 1);
    assert.equal(scroller.scrollTop, HEIGHT + 100 - CLIENT);
    setHeight(HEIGHT + 300); // +200 more before the pin's own scroll event
    await scrollEvent(); // the pin's scroll event: dist 200 now
    assert.equal(api.current.isBottomPinned(), true, "still following");
    setHeight(HEIGHT + 400);
    await rowsMeasure();
    assert.equal(pins.length, 2, "the next growth pins again");
    assert.equal(scroller.scrollTop, HEIGHT + 400 - CLIENT);
  } finally {
    await cleanup();
  }
});
