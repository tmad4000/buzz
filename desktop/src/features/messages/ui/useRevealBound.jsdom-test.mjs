import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

// A launch address is read once, when the module loads.
const RESTORED = "a".repeat(64);
window.history.replaceState(null, "", `#/channels/general?thread=${RESTORED}`);
const { useRevealBound } = await import("./useVisibleThreadReplies.ts");

const container = document.createElement("div");
const root = createRoot(container);
let bound;
function Probe({ head, messages }) {
  bound = useRevealBound(head, head, messages);
  return null;
}
const render = (head, messages = []) =>
  act(() => root.render(React.createElement(Probe, { head, messages })));

test("a thread restored at launch reveals nothing until it is reopened", () => {
  render(null);
  render(RESTORED, [{ createdAt: 10 }]);
  assert.equal(bound, null);
  render(null);
  render(RESTORED, [{ createdAt: 10 }]);
  assert.ok(bound >= 10);
});

test("a reply arriving while the panel still loads is not revealed", () => {
  const realNow = Date.now;
  try {
    Date.now = () => 1_000_000;
    render("b".repeat(64));
    assert.equal(bound, 1_000);
    Date.now = () => 1_003_000;
    render("b".repeat(64), [{ createdAt: 900 }]);
    assert.equal(bound, 1_000, "waiting does not extend the reveal");
    Date.now = () => 1_020_000;
    render("b".repeat(64), [{ createdAt: 900 }, { createdAt: 1_020 }]);
    assert.equal(bound, 1_000, "later arrivals stay new");
  } finally {
    Date.now = realNow;
  }
});
