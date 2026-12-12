import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useComposerAutofocus } from "./useComposerAutofocus.ts";

function Host({ focus, draftKey, disabled = false }) {
  useComposerAutofocus(focus, draftKey, disabled);
  return null;
}

async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (focus, draftKey, disabled = false) =>
    act(async () =>
      root.render(React.createElement(Host, { focus, draftKey, disabled })),
    );
  const cleanup = async () => {
    await act(() => root.unmount());
    container.remove();
    for (const button of document.querySelectorAll("button")) button.remove();
  };
  return { render, cleanup };
}

function focusButton(label) {
  const button = document.createElement("button");
  button.textContent = label;
  document.body.append(button);
  button.focus();
  return button;
}

test("an editor that becomes ready late does not take focus from a control focused since navigation", async () => {
  const { render, cleanup } = await mount();
  const calls = [];
  try {
    // Navigation: the editor is not mounted yet, so focus() is a no-op.
    await render(() => calls.push("not-ready"), "huddle-draft");
    assert.deepEqual(calls, ["not-ready"]);
    // The reader focuses a header control (e.g. the voice menu trigger).
    const trigger = focusButton("Voice settings");
    // The editor mounts: same draft key, new focus identity.
    await render(() => calls.push("ready"), "huddle-draft");
    assert.deepEqual(calls, ["not-ready"]);
    assert.equal(document.activeElement, trigger);
  } finally {
    await cleanup();
  }
});

test("navigation still focuses the composer, and a late editor still recovers when focus has not moved", async () => {
  const { render, cleanup } = await mount();
  const calls = [];
  try {
    focusButton("#general");
    await render(() => calls.push("not-ready"), "general");
    await render(() => calls.push("ready"), "general");
    assert.deepEqual(calls, ["not-ready", "ready"]);
    // A real navigation focuses even when a control holds focus.
    focusButton("#random");
    await render(() => calls.push("random"), "random");
    assert.deepEqual(calls, ["not-ready", "ready", "random"]);
  } finally {
    await cleanup();
  }
});

test("a late editor recovers when nothing held focus at navigation", async () => {
  const { render, cleanup } = await mount();
  const calls = [];
  try {
    document.activeElement?.blur?.();
    await render(() => calls.push("not-ready"), "general");
    await render(() => calls.push("ready"), "general");
    assert.deepEqual(calls, ["not-ready", "ready"]);
  } finally {
    await cleanup();
  }
});

test("returning from a disabled draft is a fresh navigation that autofocuses", async () => {
  const { render, cleanup } = await mount();
  const calls = [];
  try {
    await render(() => calls.push("a"), "a");
    await render(() => calls.push("b"), "b", true);
    focusButton("#a");
    await render(() => calls.push("a-again"), "a");
    assert.deepEqual(calls, ["a", "a-again"]);
  } finally {
    await cleanup();
  }
});

test("a composer that mounts late does not take focus from an open popover", async () => {
  const { render, cleanup } = await mount();
  const calls = [];
  const popper = document.createElement("div");
  popper.setAttribute("data-radix-popper-content-wrapper", "");
  try {
    document.body.append(popper);
    const toggle = document.createElement("button");
    popper.append(toggle);
    toggle.focus();
    await render(() => calls.push("mount"), "huddle-channel");
    assert.deepEqual(calls, []);
    assert.equal(document.activeElement, toggle);
  } finally {
    popper.remove();
    await cleanup();
  }
});
