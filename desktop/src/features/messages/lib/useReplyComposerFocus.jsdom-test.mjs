import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useReplyComposerFocus } from "./useReplyComposerFocus.ts";

globalThis.requestAnimationFrame ??= (callback) =>
  setTimeout(() => callback(performance.now()), 0);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

function fixture() {
  const dom = document.createElement("div");
  dom.contentEditable = "true";
  document.body.append(dom);
  let focused = 0;
  const editor = {
    isDestroyed: false,
    isEditable: true,
    view: {
      dom,
      focus: () => {
        focused++;
        dom.focus();
      },
    },
  };
  return { dom, editor, focused: () => focused };
}

async function run(editor, request) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Probe() {
    useReplyComposerFocus(
      { editor, focusPreserve: () => {} },
      { id: "reply" },
      request,
      true,
      true,
    );
    return null;
  }
  await act(async () => root.render(React.createElement(Probe)));
  await act(
    () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
  );
  return async () => {
    await act(async () => root.unmount());
    host.remove();
  };
}

test("an explicit Reply focuses its composer once", async () => {
  const { dom, editor, focused } = fixture();
  dom.scrollIntoView = () => {};
  const request = { pending: true };
  const close = await run(editor, request);
  try {
    assert.equal(focused(), 1);
    assert.equal(request.pending, false);
  } finally {
    await close();
    dom.remove();
  }
});

test("a late Reply request never takes focus from another field", async () => {
  const { dom, editor, focused } = fixture();
  const search = document.createElement("input");
  document.body.append(search);
  search.focus();
  const request = { pending: true };
  const close = await run(editor, request);
  try {
    assert.equal(focused(), 0);
    assert.equal(document.activeElement, search);
    assert.equal(request.pending, false);
  } finally {
    await close();
    dom.remove();
    search.remove();
  }
});
