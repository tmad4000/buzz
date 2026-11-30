import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useQuickLineVisit } from "./useQuickLineVisit.ts";
import { prepareQuickLineDelivery } from "./delivery.ts";
import { selectedMessageText } from "./selectedMessageText.ts";

test("an old audience read cannot resume after same-account A to B to A", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let capture;
  function Owner({ scope }) {
    capture = useQuickLineVisit(scope);
    return null;
  }
  const render = (scope) =>
    act(async () => root.render(React.createElement(Owner, { scope })));
  const signer = "a".repeat(64),
    bridge = "b".repeat(64);
  const channel = {
    id: "11111111-1111-4111-8111-111111111111",
    channelType: "dm",
    isMember: true,
    visibility: "private",
    memberPubkeys: [signer, bridge],
  };
  const ref = {
    destination: "paseo",
    isChannel: (value) => value === channel.id,
    signerPubkey: signer,
    memberPubkeys: channel.memberPubkeys,
    visibility: "private",
  };
  try {
    await render("A");
    const old = capture;
    let release;
    const waiting = prepareQuickLineDelivery(
      ref,
      channel.id,
      signer,
      null,
      { text: "old", context: null },
      old,
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const rejected = assert.rejects(waiting, /scope changed/);
    await render("B");
    await render("A");
    assert.equal(old(), false);
    assert.equal(capture(), true);
    release({ source: { channel }, target: { channel } });
    await rejected;
    const latest = capture;
    await act(async () => root.unmount());
    assert.equal(latest(), false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

test("StrictMode retains the committed visit and retires it on unmount", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let active;
  function Owner() {
    active = useQuickLineVisit("one");
    return null;
  }
  await act(async () =>
    root.render(
      React.createElement(React.StrictMode, null, React.createElement(Owner)),
    ),
  );
  assert.equal(active(), true);
  await act(async () => root.unmount());
  host.remove();
  assert.equal(active(), false);
});

test("selection quotation accepts only one delivered-message body, never editor or cross-surface text", () => {
  const host = document.createElement("div");
  host.innerHTML =
    '<section data-testid="message-timeline"><div data-testid="message-body">visible body</div><div contenteditable="true" data-testid="message-body">draft secret</div></section><div>sidebar secret</div>';
  document.body.append(host);
  const selection = window.getSelection();
  const select = (start, end = start) => {
    const range = document.createRange();
    range.setStart(start, 0);
    range.setEnd(end, end.textContent.length);
    selection.removeAllRanges();
    selection.addRange(range);
  };
  try {
    select(host.querySelector('[data-testid="message-body"]').firstChild);
    assert.equal(selectedMessageText(selection), "visible body");
    select(host.querySelector("[contenteditable]").firstChild);
    assert.equal(selectedMessageText(selection), "");
    select(
      host.querySelector('[data-testid="message-body"]').firstChild,
      host.lastChild.firstChild,
    );
    assert.equal(selectedMessageText(selection), "");
  } finally {
    selection.removeAllRanges();
    host.remove();
  }
});
