import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

// 12.3 hotfix (Jacob 2026-12-23: "when I'm typing in a reply to the
// bottommost message, it totally jumps off screen", with the text zoomed).
// Lane d123r reproduced it on 12.0, 12.1 and 12.2 once the reader is off the
// live bottom (at rem zoom the composer dock covers the bottom thread, so the
// reader has to scroll up to reach its inline composer). The focused inline
// editor is the reading anchor, held by its top, so each new line grew the
// composer downward under the dock; the browser does not reveal a caret
// there (the dock overlays the scroller). The caret must stay in view.

const CLIENT = 631;
const VIEW_TOP = 80;
const HEADER = 83;
const DOCK = 120;
const DOCK_TOP = VIEW_TOP + CLIENT - DOCK; // 591
const LINE = 24;

function Harness({ hostRef, listRef, itemsLengthRef }) {
  useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

async function mountTyping({
  inline = true,
  caretBox = "line",
  wrapped = false,
} = {}) {
  const frames = [];
  const observers = [];
  const saved = {
    raf: globalThis.requestAnimationFrame,
    caf: globalThis.cancelAnimationFrame,
    ro: globalThis.ResizeObserver,
    rects: Range.prototype.getClientRects,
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
    <div data-buzz-conversation-scroll="true" style="padding-top: ${HEADER}px">
      <div>
        <article data-message-id="root"></article>
        ${inline ? '<div data-testid="inline-thread">' : "<div>"}
          <form data-testid="message-composer">
            ${
              wrapped
                ? '<div data-testid="message-input-scroll"><div data-testid="message-input" contenteditable="true" tabindex="0"><p>draft<br><br></p></div></div>'
                : '<div data-testid="message-input" contenteditable="true" tabindex="0">draft</div>'
            }
            <button type="submit" data-testid="send-message">Send</button>
          </form>
        </div>
      </div>
    </div>
    <div data-testid="channel-composer-overlay"></div>`;
  document.body.append(host);
  const scroller = host.firstElementChild;
  const geometry = { lines: 2 };
  let scrollTop = 1000;
  Object.defineProperties(scroller, {
    clientHeight: { configurable: true, value: CLIENT },
    scrollHeight: { configurable: true, get: () => 4000 },
    scrollTop: {
      configurable: true,
      get: () => scrollTop,
      set: (value) => {
        scrollTop = Math.max(0, Math.min(4000 - CLIENT, value));
      },
    },
  });
  scroller.getBoundingClientRect = () => ({
    top: VIEW_TOP,
    bottom: VIEW_TOP + CLIENT,
    left: 0,
    right: 800,
    height: CLIENT,
  });
  host.querySelector(
    '[data-testid="channel-composer-overlay"]',
  ).getBoundingClientRect = () => ({
    top: DOCK_TOP,
    bottom: DOCK_TOP + DOCK,
    height: DOCK,
  });
  // Content y: the root row at 1100..1200, the editor from 1220, growing.
  const at = (y) => VIEW_TOP + y - scrollTop;
  host.querySelector("article").getBoundingClientRect = () => ({
    top: at(1100),
    bottom: at(1200),
    height: 100,
  });
  const editor = host.querySelector('[data-testid="message-input"]');
  // Wrapped: the composer's max-h-32 scroller (message-input-scroll) shows
  // a 128 px window at the editor's place, scrolled to the end of a long
  // draft, so the editor box extends ABOVE it by the hidden lines.
  const WINDOW = 128;
  const editorRect = () =>
    wrapped && geometry.lines * LINE > WINDOW
      ? {
          top: at(1220) + WINDOW - geometry.lines * LINE,
          bottom: at(1220) + WINDOW,
          height: geometry.lines * LINE,
        }
      : {
          top: at(1220),
          bottom: at(1220 + geometry.lines * LINE),
          height: geometry.lines * LINE,
        };
  if (wrapped)
    host.querySelector(
      '[data-testid="message-input-scroll"]',
    ).getBoundingClientRect = () => ({
      top: at(1220),
      bottom: at(1220) + Math.min(WINDOW, geometry.lines * LINE),
      height: Math.min(WINDOW, geometry.lines * LINE),
    });
  // A hard-break paragraph holds every line of the draft.
  if (wrapped)
    host.querySelector("p").getBoundingClientRect = () => editorRect();
  editor.getBoundingClientRect = editorRect;
  // The composer toolbar (Send) sits right under the editor.
  const sendRect = () => ({
    top: editorRect().bottom + 4,
    bottom: editorRect().bottom + 36,
    height: 32,
  });
  host.querySelector('[data-testid="send-message"]').getBoundingClientRect =
    sendRect;
  editor.closest("form").getBoundingClientRect = () => ({
    top: editorRect().top,
    bottom: sendRect().bottom,
    height: sendRect().bottom - editorRect().top,
  });
  Object.defineProperty(editor, "isContentEditable", { value: true });
  // jsdom has no layout: the caret at the selection's focus is the editor's
  // last line (typing at the end), or no box at all (an empty line).
  Range.prototype.getClientRects = () =>
    caretBox === "line"
      ? [
          {
            top: editorRect().bottom - LINE,
            bottom: editorRect().bottom,
            height: LINE,
          },
        ]
      : [];
  const reactRoot = createRoot(document.createElement("div"));
  await act(async () => {
    reactRoot.render(
      React.createElement(Harness, {
        hostRef: { current: host },
        listRef: {
          current: {
            scrollSize: 4000,
            viewportSize: CLIENT,
            scrollOffset: 1000,
            scrollToIndex: () => {},
            scrollTo: () => {},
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
  editor.focus();
  editor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  if (wrapped) {
    // The caret on the blank last line: the paragraph, after its last <br>.
    const paragraph = editor.querySelector("p");
    document.getSelection().collapse(paragraph, paragraph.childNodes.length);
  } else document.getSelection().collapse(editor.firstChild, 5);
  await flush();
  // Rows measure (a ResizeObserver frame) without any input.
  const measure = async () => {
    for (const observer of observers) observer.callback([]);
    await flush();
  };
  // The reader types one more wrapped line: input, the editor grows, rows
  // measure.
  const typeLine = async () => {
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    geometry.lines += 1;
    await measure();
  };
  // The reader wheels up, away from the caret.
  const wheelAway = async () => {
    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -300 }));
    scroller.scrollTop -= 300;
    scroller.dispatchEvent(new Event("scroll"));
    await flush();
  };
  const cleanup = async () => {
    await act(async () => reactRoot.unmount());
    host.remove();
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.cancelAnimationFrame = saved.caf;
    globalThis.ResizeObserver = saved.ro;
    Range.prototype.getClientRects = saved.rects;
  };
  return {
    cleanup,
    editorRect,
    geometry,
    measure,
    scroller,
    sendRect,
    typeLine,
    wheelAway,
  };
}

test("typing in an inline reply composer keeps the caret above the composer dock", async () => {
  const { cleanup, editorRect, sendRect, typeLine } = await mountTyping();
  try {
    // Starts in view: editor 300..348, dock top 591.
    assert.ok(editorRect().bottom < DOCK_TOP);
    for (let line = 0; line < 14; line++) await typeLine();
    // 16 lines tall now: without the fix its bottom (the caret) is at 684,
    // under the dock.
    assert.ok(
      editorRect().bottom <= DOCK_TOP,
      `caret bottom ${editorRect().bottom} must clear the dock top ${DOCK_TOP}`,
    );
    assert.ok(
      sendRect().bottom <= DOCK_TOP,
      `Send ${sendRect().bottom} stays above the dock top ${DOCK_TOP} (review 4)`,
    );
    assert.ok(
      sendRect().bottom > DOCK_TOP - LINE,
      "the timeline moves only as far as needed",
    );
  } finally {
    await cleanup();
  }
});

test("a focused editor outside an inline thread is not moved", async () => {
  const { cleanup, scroller, typeLine } = await mountTyping({ inline: false });
  try {
    for (let line = 0; line < 14; line++) await typeLine();
    assert.equal(scroller.scrollTop, 1000);
  } finally {
    await cleanup();
  }
});

// Review REVIEW-123-HOTFIX-SONNET (1): a reader who wheels away while the
// inline editor keeps focus must not be pulled back to the caret by the next
// row measurement or render; typing again follows the caret again.
test("wheeling away from a focused inline editor is not yanked back to its caret", async () => {
  const { cleanup, editorRect, measure, scroller, typeLine, wheelAway } =
    await mountTyping();
  try {
    for (let line = 0; line < 14; line++) await typeLine();
    await wheelAway();
    const away = scroller.scrollTop;
    // Rows measure and the editor re-renders (e.g. a draft save): no input.
    await measure();
    await measure();
    assert.equal(scroller.scrollTop, away, "no yank back to the caret");
    // The reader types again: the caret is followed again.
    await typeLine();
    assert.ok(
      editorRect().bottom <= DOCK_TOP,
      "typing follows the caret again",
    );
  } finally {
    await cleanup();
  }
});

test("focusing an inline editor without typing does not move the timeline", async () => {
  const { cleanup, geometry, measure, scroller } = await mountTyping();
  try {
    geometry.lines = 16; // e.g. a long restored draft, already under the dock
    await measure();
    assert.equal(scroller.scrollTop, 1000);
  } finally {
    await cleanup();
  }
});

// Review (3): an empty line gives the caret no box; the editor's last line is
// no stand-in (its own inner scroller may show another part), so skip.
test("a caret with no box of its own moves nothing", async () => {
  const { cleanup, scroller, typeLine } = await mountTyping({
    caretBox: "none",
  });
  try {
    for (let line = 0; line < 14; line++) await typeLine();
    assert.equal(scroller.scrollTop, 1000);
  } finally {
    await cleanup();
  }
});

// Review r2 (MUST): the editor sits in the composer's max-h-32 scroller
// (message-input-scroll). On a blank line after Shift+Enter the caret has no
// box of its own and the fallback takes the whole hard-break paragraph,
// including lines scrolled out of that scroller: clipped to the editor alone,
// that box reached far above the header and jumped the timeline.
test("a blank line in a long draft scrolled inside its composer does not jump the timeline", async () => {
  const { cleanup, geometry, scroller, typeLine } = await mountTyping({
    caretBox: "none",
    wrapped: true,
  });
  try {
    geometry.lines = 20; // a long draft, scrolled to its end in the window
    await typeLine();
    assert.equal(scroller.scrollTop, 1000, "no timeline jump");
  } finally {
    await cleanup();
  }
});
