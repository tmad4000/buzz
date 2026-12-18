import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const { MessageTextLabels } = await import("./MessageTextLabels.tsx");
const { TooltipProvider } = await import("@/shared/ui/tooltip");

const hex = (c) => c.repeat(64);
const AUTHOR = hex("a");
const AGENT = hex("b");
const lbl = (n, overrides) => ({
  id: n.toString(16).padStart(64, "0"),
  targetId: hex("1"),
  signerPubkey: hex("e"),
  signerRole: "bridge",
  text: "Needs your OK",
  code: "bridge.needs_ok",
  reason: null,
  action: null,
  severity: "blocked",
  createdAt: n,
  ...overrides,
});

async function render(props) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(MessageTextLabels, props),
      ),
    );
  });
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("chip: icon + words, accessible name carries text, severity and signer", async () => {
  const profiles = { [AGENT]: { displayName: "Scout" } };
  const view = await render({
    labels: [
      lbl(1),
      lbl(2, {
        signerPubkey: AGENT,
        signerRole: "agent",
        text: "Superseded",
        severity: "info",
      }),
      lbl(3, {
        signerPubkey: AUTHOR,
        signerRole: "author",
        text: "Draft",
        severity: "info",
      }),
    ],
    currentPubkey: AUTHOR,
    profiles,
  });
  const list = view.container.querySelector('ul[aria-label="Message labels"]');
  assert.ok(list);
  const chips = [
    ...view.container.querySelectorAll('[data-testid="message-text-label"]'),
  ];
  assert.deepEqual(
    chips.map((chip) => chip.getAttribute("aria-label")),
    [
      "Needs you: Needs your OK · Bridge",
      "Note: Superseded · Scout",
      "Note: Draft · You",
    ],
  );
  for (const chip of chips) {
    assert.equal(chip.getAttribute("role"), "status");
    // Not colour-only: an icon and visible words are present.
    assert.ok(chip.querySelector("svg[aria-hidden]"));
    assert.ok(chip.textContent.trim().length > 0);
    // Read-only: no buttons, links or tab stops inside a label.
    assert.equal(chip.querySelector("button, a, [tabindex]"), null);
  }
  await view.unmount();
});

test("label text renders as text, never HTML, and truncates with full name kept", async () => {
  const evil =
    '<img src=x onerror="alert(1)"> and a long tail that keeps going';
  const view = await render({
    labels: [lbl(1, { text: evil, severity: "error" })],
  });
  assert.equal(view.container.querySelector("img"), null);
  const chip = view.container.querySelector(
    '[data-testid="message-text-label"]',
  );
  assert.equal(chip.getAttribute("aria-label"), `Error: ${evil} · Bridge`);
  assert.ok(chip.textContent.includes("…"));
  await view.unmount();
});

test("at most 3 chips, then +N; nothing renders without labels", async () => {
  const view = await render({ labels: [1, 2, 3, 4, 5].map((n) => lbl(n)) });
  assert.equal(
    view.container.querySelectorAll('[data-testid="message-text-label"]')
      .length,
    3,
  );
  assert.ok(view.container.textContent.includes("2 more labels"));
  await view.unmount();
  const empty = await render({ labels: [] });
  assert.equal(empty.container.innerHTML, "");
  await empty.unmount();
});

test("the optional reason joins the accessible name and tooltip text", async () => {
  const view = await render({
    labels: [
      lbl(1, {
        text: "Not delivered",
        severity: "error",
        reason: "Scout isn't in #ops",
      }),
    ],
  });
  const chip = view.container.querySelector(
    '[data-testid="message-text-label"]',
  );
  assert.equal(
    chip.getAttribute("aria-label"),
    "Error: Not delivered · Bridge. Scout isn't in #ops",
  );
  await view.unmount();
});
