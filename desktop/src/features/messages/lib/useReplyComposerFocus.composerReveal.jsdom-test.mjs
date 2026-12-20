import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useReplyComposerFocus } from "./useReplyComposerFocus.ts";

// Root ruling 12.0 (inline-threads.spec.ts:8, option 1): a Reply reveal
// brings the whole reply composer above the composer dock, Send included.
// Lane diag d120-ec2diag3: with the timeline at its bottom, the editor line
// cleared the dock but the toolbar row put Send at y=601 under the dock
// (top ~548), and ec2 revealed nothing because it only measured the editor.

function Harness({ editor, request }) {
  useReplyComposerFocus(
    { editor, focusPreserve: () => {} },
    { id: "target" },
    request,
    true,
    true,
  );
  return null;
}

test("a Reply reveal clears the whole composer, Send included, above the dock", async () => {
  const frames = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  const reveals = [];
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = function (options) {
    reveals.push({ testid: this.dataset.testid, options });
  };

  const pane = document.createElement("div");
  pane.innerHTML = `
    <div data-buzz-conversation-scroll="true">
      <div data-testid="inline-thread">
        <article data-message-id="target"></article>
        <form data-testid="message-composer">
          <div data-testid="message-input" contenteditable="true" tabindex="0"></div>
          <button type="submit" data-testid="send-message">Send</button>
        </form>
      </div>
    </div>
    <div data-testid="channel-composer-overlay"></div>`;
  document.body.append(pane);
  const rect = (top, bottom) => () => ({ top, bottom, height: bottom - top });
  const scroller = pane.querySelector("[data-buzz-conversation-scroll]");
  const input = pane.querySelector('[data-testid="message-input"]');
  scroller.getBoundingClientRect = rect(40, 711);
  pane.querySelector(
    '[data-testid="channel-composer-overlay"]',
  ).getBoundingClientRect = rect(548, 711);
  pane.querySelector('[data-message-id="target"]').getBoundingClientRect = rect(
    300,
    350,
  );
  // The editor line clears the dock; the toolbar row with Send does not.
  input.getBoundingClientRect = rect(490, 530);
  pane.querySelector('[data-testid="message-composer"]').getBoundingClientRect =
    rect(470, 620);

  const editor = {
    isDestroyed: false,
    isEditable: true,
    view: { dom: input, focus: () => input.focus() },
  };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => {
      root.render(
        React.createElement(Harness, { editor, request: { pending: true } }),
      );
    });
    for (const callback of frames.splice(0)) callback(performance.now());
    assert.equal(document.activeElement, input, "Reply focuses the editor");
    assert.equal(reveals.length, 1, "Send under the dock needs a reveal");
    assert.equal(reveals[0].testid, "message-composer");
    assert.equal(reveals[0].options.block, "nearest");
  } finally {
    await act(async () => root.unmount());
    pane.remove();
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancel;
  }
});
