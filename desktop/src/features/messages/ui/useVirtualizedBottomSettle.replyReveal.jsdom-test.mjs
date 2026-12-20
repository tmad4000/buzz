import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { revealReply } from "../lib/replyReveal.ts";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// 12.0 lane run d120-eg-is, inline-threads.spec.ts:17 ("composer under
// dock"). The recorder logged writes = [scrollIntoView message-composer,
// scrollTop 904->846, scrollIntoView message-composer]: ec2's Reply reveal
// fired, then g1d's reading-anchor correction dragged the timeline back to
// the focused editor's pre-reveal offset, and ec2's settle check revealed
// again. Root's ruling allows at most ONE reveal scroll. The reveal's scroll
// lands in the frame where the composer grows (the reply banner and the
// expanded toolbar), so g1d treated it as layout compensation, did not
// adopt it, and restored the old anchor.

const VIEW_TOP = 40;
const DOCK_TOP = 547;

function Harness({ apiRef, hostRef, listRef, itemsLengthRef }) {
  apiRef.current = useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

test("a Reply reveal in a layout-change frame is adopted, not undone by the anchor correction", async () => {
  const frames = [];
  const observers = [];
  const saved = {
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame,
    ro: globalThis.ResizeObserver,
    siv: HTMLElement.prototype.scrollIntoView,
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
        <div data-testid="inline-thread">
          <article data-message-id="target"></article>
          <form data-testid="message-composer">
            <div data-testid="message-input" contenteditable="true" tabindex="0"></div>
            <button type="submit" data-testid="send-message">Send</button>
          </form>
        </div>
      </div>
    </div>
    <div data-testid="channel-composer-overlay"></div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: 631 },
    scrollHeight: { configurable: true, value: 1631 },
  });
  // Content coordinates; every rect follows scrollTop like a real scroller.
  const at = (top, bottom) => () => ({
    top: VIEW_TOP + top - scroller.scrollTop,
    bottom: VIEW_TOP + bottom - scroller.scrollTop,
    height: bottom - top,
  });
  scroller.getBoundingClientRect = () => ({
    top: VIEW_TOP,
    bottom: VIEW_TOP + 631,
    height: 631,
  });
  host.querySelector(
    '[data-testid="channel-composer-overlay"]',
  ).getBoundingClientRect = () => ({ top: DOCK_TOP, bottom: 711, height: 164 });
  host.querySelector('[data-message-id="target"]').getBoundingClientRect = at(
    1250,
    1300,
  );
  const form = host.querySelector('[data-testid="message-composer"]');
  const editor = host.querySelector('[data-testid="message-input"]');
  form.getBoundingClientRect = at(1350, 1442); // bottom 582 > dock 547
  editor.getBoundingClientRect = at(1360, 1390);
  for (const element of [
    scroller.firstElementChild,
    host.querySelector('[data-testid="inline-thread"]'),
    host.querySelector('[data-testid="send-message"]'),
  ])
    element.getBoundingClientRect = at(1250, 1442);

  const writes = [];
  let scrollTop = 900; // 100 px above the bottom: not bottom-held
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value) => {
      const next = Math.max(0, Math.min(1000, value));
      if (next !== scrollTop) writes.push(`${scrollTop}->${next}`);
      scrollTop = next;
    },
  });

  // Chrome: the composer grows (ResizeObserver) and the reveal's scroll
  // lands in that same frame.
  HTMLElement.prototype.scrollIntoView = function () {
    for (const observer of observers) observer.callback([]);
    scroller.scrollTop += 58;
    scroller.dispatchEvent(new Event("scroll"));
  };

  const refs = {
    api: { current: null },
    host: { current: host },
    itemsLength: { current: 5 },
    list: {
      current: {
        scrollSize: 1631,
        viewportSize: 631,
        scrollOffset: 900,
        scrollToIndex: () => writes.push("pin"),
      },
    },
  };
  const root = createRoot(document.createElement("div"));
  const flush = async () => {
    for (let round = 0; round < 4; round++) {
      await Promise.resolve();
      for (const callback of frames.splice(0)) callback(performance.now());
    }
  };
  try {
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          apiRef: refs.api,
          hostRef: refs.host,
          listRef: refs.list,
          itemsLengthRef: refs.itemsLength,
        }),
      );
    });
    editor.focus();
    await flush();
    writes.length = 0;

    assert.equal(
      revealReply(form, null, "smooth"),
      true,
      "Send under the dock",
    );
    await flush();
    assert.deepEqual(
      writes,
      ["900->958"],
      "exactly the reveal's own scroll; nothing drags it back",
    );
    assert.equal(scroller.scrollTop, 958);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.cancelAnimationFrame = saved.caf;
    globalThis.ResizeObserver = saved.ro;
    HTMLElement.prototype.scrollIntoView = saved.siv;
  }
});
