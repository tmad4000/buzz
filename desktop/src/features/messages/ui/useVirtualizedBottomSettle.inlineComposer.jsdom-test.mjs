import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// 12.0 ec2/g1d rework, the lost-Send mode of inline-threads.spec.ts:8
// (lines 82 and 266). Lane diag d120-ec2diag3 run-3: the timeline sat 31 px
// above its bottom with the inline draft focused. Pressing Send moved focus
// from the editor to its own Send button. A button is neither editable nor
// inside a message row, so the hook saw no reading interaction. It treated
// the reader as idle within 32 px of the bottom and pinned to the bottom
// (scrollTop 961 -> 992) between mousedown and mouseup. Send moved 31 px up,
// pointerup hit another element, and the click went to the footer: no submit.

function Harness({ apiRef, hostRef, listRef, itemsLengthRef }) {
  apiRef.current = useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

async function mountInlineDraft() {
  const frames = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};

  const host = document.createElement("div");
  host.innerHTML = `
    <div data-buzz-conversation-scroll="true">
      <div>
        <div data-testid="inline-thread">
          <article data-message-id="root"></article>
          <form data-testid="message-composer">
            <div data-testid="message-input" contenteditable="true" tabindex="0"></div>
            <button type="button" data-testid="toolbar-emoji">Emoji</button>
            <button type="submit" data-testid="send-message">Send</button>
          </form>
        </div>
      </div>
    </div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  // Geometry from the diag: 31 px above the bottom, inside the 32 px band.
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: 631 },
    scrollHeight: { configurable: true, value: 1623 },
  });
  scroller.scrollTop = 961;
  scroller.getBoundingClientRect = () => ({ top: 40, bottom: 671 });
  for (const element of scroller.querySelectorAll("*"))
    element.getBoundingClientRect = () => ({ top: 300, bottom: 420 });

  const pins = [];
  const refs = {
    api: { current: null },
    host: { current: host },
    itemsLength: { current: 5 },
    list: {
      current: {
        scrollSize: 1623,
        viewportSize: 631,
        scrollOffset: 961,
        scrollToIndex: (index, options) => pins.push({ index, options }),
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
      }),
    );
  });
  const flush = async () => {
    for (let round = 0; round < 4; round++) {
      await Promise.resolve();
      for (const callback of frames.splice(0)) callback(performance.now());
    }
  };
  const cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancel;
  };
  return { cleanup, flush, host, pins, scroller };
}

test("pressing Send in a focused inline draft near the bottom does not pin the timeline mid-click", async () => {
  const { cleanup, flush, host, pins, scroller } = await mountInlineDraft();
  try {
    const editor = host.querySelector('[data-testid="message-input"]');
    const send = host.querySelector('[data-testid="send-message"]');
    editor.focus();
    await flush();
    assert.equal(document.activeElement, editor);
    assert.deepEqual(pins, [], "a focused draft holds the reading position");

    // mousedown on Send: focus moves from the editor to its own Send button.
    send.focus();
    await flush();
    assert.equal(document.activeElement, send);
    assert.deepEqual(
      pins,
      [],
      "focus on the draft's own Send must not hand the timeline to the bottom pin",
    );
    assert.equal(scroller.scrollTop, 961, "Send stays under the pointer");
  } finally {
    await cleanup();
  }
});

test("leaving the inline composer altogether still resumes the bottom pin", async () => {
  const { cleanup, flush, host, pins } = await mountInlineDraft();
  try {
    const outside = document.createElement("button");
    document.body.append(outside);
    host.querySelector('[data-testid="message-input"]').focus();
    await flush();
    outside.focus();
    await flush();
    assert.equal(pins.length, 1, "idle near the bottom re-pins as before");
    outside.remove();
  } finally {
    await cleanup();
  }
});

// Review nit (REVIEW-120-EC2-SONNET): nothing refocuses the editor after a
// submit. In Chrome, Send then disables (empty composer, or sending) and
// focus falls to <body> (lane diag v1: focusout button[Sending] -> body), so
// the reader is idle again and the bottom pin resumes.
test("after a submit Send loses focus to the body and the bottom pin resumes", async () => {
  const { cleanup, flush, host, pins } = await mountInlineDraft();
  try {
    const send = host.querySelector('[data-testid="send-message"]');
    host.querySelector('[data-testid="message-input"]').focus();
    await flush();
    send.focus();
    await flush();
    assert.deepEqual(pins, [], "held through the click");
    // Chrome blurs Send when it disables; jsdom cannot blur a disabled
    // element, so blur first and then disable, which ends in the same state.
    send.blur();
    send.disabled = true;
    await flush();
    assert.equal(document.activeElement, document.body);
    assert.equal(pins.length, 1, "idle near the bottom re-pins after submit");
  } finally {
    await cleanup();
  }
});

test("a focused toolbar control holds the draft's position until focus leaves", async () => {
  const { cleanup, flush, host, pins } = await mountInlineDraft();
  try {
    host.querySelector('[data-testid="message-input"]').focus();
    await flush();
    host.querySelector('[data-testid="toolbar-emoji"]').focus();
    await flush();
    assert.deepEqual(pins, [], "the reader is still acting in the draft");
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    await flush();
    assert.equal(pins.length, 1, "leaving the composer re-pins");
    outside.remove();
  } finally {
    await cleanup();
  }
});
