import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { markReplyReveal } from "./virtualizedReadingAnchor.ts";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// Two lane findings on the 12.0 rework, both at the timeline's live bottom.
//
// messaging.spec.ts:4208 (d120-n2-4208, valid load 7.1, 4/9 on 2c2528dd7,
// 9/9 before it): 2c2528dd7 switched the header scroll padding on when a
// row was HOVER-held at the bottom. The test's source.hover() changed the
// scroll geometry, and the Reply click that followed landed elsewhere. A
// hover (or a focus) must never change scroll geometry.
//
// inline-threads.spec.ts:1560 (d120-nt-is, hovered 4/4): "before: st=1897
// dist=0 pad='' ...; after: st=882". A programmatic reveal adopted while the
// reader held a row at the bottom, where the padding is off, landed its
// target at the scroller top (80), under the 163 px header. The hook clears
// the header once that upward scroll settles.

const HEADER_INSET = 83; // scroller padding-top: header 163 - scroller top 80

function Harness({ hostRef, listRef, itemsLengthRef }) {
  useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

async function mountAtBottom() {
  const saved = {
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame,
  };
  const frames = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  const host = document.createElement("div");
  host.innerHTML = `
    <div data-buzz-conversation-scroll="true" style="padding-top: ${HEADER_INSET}px">
      <div>
        <article data-message-id="tall-root"><button data-testid="reply">Reply</button></article>
        <div data-testid="inline-thread">
          <form data-testid="message-composer">
            <div data-testid="message-input" contenteditable="true" tabindex="0"></div>
          </form>
        </div>
      </div>
    </div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: 631 },
    scrollHeight: { configurable: true, value: 2528 },
  });
  scroller.scrollTop = 1897; // the live bottom, as in the lane log
  scroller.getBoundingClientRect = () => ({ top: 80, bottom: 711 });
  for (const element of scroller.querySelectorAll("*"))
    element.getBoundingClientRect = () => ({ top: 200, bottom: 600 });
  // The root's Reply follows the scroll: at scrollTop 882 its top sits
  // exactly at the scroller top (80), as after scrollIntoView({ block:
  // "nearest" }) from below; at the live bottom it is far above the view.
  host.querySelector('[data-testid="reply"]').getBoundingClientRect = () => {
    const top = 80 + 882 - scroller.scrollTop;
    return { top, bottom: top + 32 };
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(
      React.createElement(Harness, {
        hostRef: { current: host },
        listRef: { current: { scrollToIndex() {} } },
        itemsLengthRef: { current: 5 },
      }),
    );
  });
  const flush = async () => {
    for (let round = 0; round < 3; round++) {
      await Promise.resolve();
      for (const callback of frames.splice(0)) callback(performance.now());
    }
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
  // An external scroll as Chrome reports it: position first, then the event.
  const externalScroll = (top) => {
    scroller.scrollTop = top;
    scroller.dispatchEvent(new Event("scroll"));
  };
  const hover = () =>
    host
      .querySelector('[data-testid="reply"]')
      .dispatchEvent(new Event("pointermove", { bubbles: true }));
  const cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.cancelAnimationFrame = saved.caf;
  };
  return { cleanup, externalScroll, flush, host, hover, scroller, settle };
}

test("hovering a bottom row changes neither the scroll padding nor its position", async () => {
  const { cleanup, flush, hover, scroller, settle } = await mountAtBottom();
  try {
    const padding = scroller.style.scrollPaddingTop;
    hover();
    await flush();
    await settle();
    assert.equal(scroller.style.scrollPaddingTop, padding, "padding unchanged");
    assert.equal(scroller.scrollTop, 1897, "no scroll");
  } finally {
    await cleanup();
  }
});

test("focusing an inline draft at the bottom changes neither the scroll padding nor its position", async () => {
  const { cleanup, flush, host, scroller, settle } = await mountAtBottom();
  try {
    const padding = scroller.style.scrollPaddingTop;
    host.querySelector('[data-testid="message-input"]').focus();
    await flush();
    await settle();
    assert.equal(scroller.style.scrollPaddingTop, padding);
    assert.equal(scroller.scrollTop, 1897);
  } finally {
    await cleanup();
  }
});

test("a reveal adopted from the unpadded bottom lands below the header, once", async () => {
  const { cleanup, externalScroll, flush, hover, scroller, settle } =
    await mountAtBottom();
  try {
    hover();
    await flush();
    // scrollIntoView({ block: "nearest" }) of a control above the viewport,
    // with no scroll padding: its top lands at the scroller top (lane: 882).
    externalScroll(882);
    await flush();
    await settle();
    assert.equal(
      scroller.scrollTop,
      882 - HEADER_INSET,
      "moved down by the header inset once the reveal settled",
    );
    await settle();
    assert.equal(scroller.scrollTop, 882 - HEADER_INSET, "and only once");
  } finally {
    await cleanup();
  }
});

test("a small upward nudge or a Reply reveal gets no header correction", async () => {
  const { cleanup, externalScroll, flush, hover, scroller, settle } =
    await mountAtBottom();
  try {
    hover();
    await flush();
    externalScroll(1896); // a 1 px nudge
    await flush();
    await settle();
    assert.equal(scroller.scrollTop, 1896, "a nudge is not a reveal");

    // ec2's Reply reveal already includes the header in its own margin.
    externalScroll(1897);
    await flush();
    markReplyReveal(scroller);
    externalScroll(1500);
    await flush();
    await settle();
    assert.equal(scroller.scrollTop, 1500, "a Reply reveal is left alone");
  } finally {
    await cleanup();
  }
});

// Review REVIEW-121-STACK-SONNET M1: the pending correction was re-armed by
// every scroll and never cancelled by the reader, so a wheel within 120 ms
// of a reveal left a spurious header-sized shift afterwards.
test("reader input after a reveal cancels the pending header correction", async () => {
  const { cleanup, externalScroll, flush, host, scroller, settle } =
    await mountAtBottom();
  try {
    // A focused draft holds the row, and focus survives the wheel (hover
    // would not, and would already skip the correction).
    host.querySelector('[data-testid="message-input"]').focus();
    await flush();
    externalScroll(882); // the reveal: the Reply lands at the scroller top
    await flush();
    scroller.dispatchEvent(new Event("wheel")); // the reader takes over
    await settle();
    assert.equal(scroller.scrollTop, 882, "no correction after the wheel");
  } finally {
    await cleanup();
  }
});

// Review M2: the correction was not gated on anything actually sitting under
// the header, so a small upward scroll at the bottom got the full inset.
test("a small upward scroll that leaves nothing under the header gets no correction", async () => {
  const { cleanup, externalScroll, flush, hover, scroller, settle } =
    await mountAtBottom();
  try {
    hover();
    await flush();
    externalScroll(1877); // 20 px up; nothing lands at the scroller top
    await flush();
    await settle();
    assert.equal(scroller.scrollTop, 1877);
  } finally {
    await cleanup();
  }
});
