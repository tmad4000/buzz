import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const { ThreadStatusControl, threadStatusSummary } = await import(
  "./ThreadStatusControl.tsx"
);
const { threadStatusHotkey, nextThreadStatusTurn } = await import(
  "./useThreadStatusActions.ts"
);
const { BRIDGE_STATUS_SIGNER } = await import(
  "@/features/messages/lib/bridgeStatusCard"
);

const hex = (c) => c.repeat(64);
const ME = hex("a");
const NORA = hex("b");
const profiles = { [NORA]: { displayName: "Nora" } };

const entry = (n, overrides = {}) => ({
  id: n.toString(16).padStart(64, "0"),
  pubkey: NORA,
  createdAt: 1_700_000_000 + n,
  status: "open",
  prev: "none",
  turn: [],
  reason: null,
  source: null,
  evidence: null,
  agent: null,
  conflict: false,
  superseded: false,
  ...overrides,
});
const view = (overrides = {}) => {
  const history = overrides.history ?? [entry(1, { turn: [ME] })];
  return {
    status: "open",
    turn: [ME],
    agent: null,
    conflict: false,
    effectiveEventId: history[history.length - 1].id,
    history,
    ...overrides,
  };
};

let root;
let calls;
const actions = (overrides = {}) => ({
  pending: null,
  error: null,
  setStatus: (state) => calls.push(state),
  handleHotkey: (event) => {
    const state = threadStatusHotkey(event);
    if (!state) return false;
    event.preventDefault();
    calls.push(state);
    return true;
  },
  ...overrides,
});
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 30)));

async function render(props) {
  calls = [];
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(ThreadStatusControl, {
        currentPubkey: ME,
        profiles,
        ...props,
      }),
    );
  });
  return container;
}
const trigger = () =>
  document.querySelector('[data-testid="thread-status-trigger"]');
const radios = () => [...document.querySelectorAll('[role="menuitemradio"]')];
async function key(target, value, init = {}) {
  await act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: value,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
  await settle();
}
async function openWithKeyboard() {
  trigger().focus();
  await key(trigger(), "Enter");
}

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

test("read-only pill: one status owner, no button, conflict named", async () => {
  const container = await render({
    view: view({ conflict: true }),
    actions: null,
  });
  const pill = container.querySelector("[data-thread-status]");
  assert.equal(
    pill.getAttribute("aria-label"),
    "Thread status: Open · waiting on You, changed concurrently",
  );
  assert.equal(container.querySelector("button"), null);
  assert.equal(pill.dataset.threadStatus, "open");
});

test("no status and no write access renders nothing", async () => {
  const container = await render({ view: undefined, actions: null });
  assert.equal(container.innerHTML, "");
});

test("no status with write access offers Set status", async () => {
  await render({ view: undefined, actions: actions() });
  assert.equal(trigger().getAttribute("aria-label"), "Set thread status");
  assert.equal(trigger().dataset.threadStatus, "none");
});

test("keyboard: Enter opens the menu, the current state is checked, choosing sets it", async () => {
  await render({ view: view(), actions: actions() });
  await openWithKeyboard();
  assert.deepEqual(
    radios().map((item) => [
      item.textContent,
      item.getAttribute("aria-checked"),
    ]),
    [
      ["OpenO", "true"],
      ["In progressP", "false"],
      ["DoneD", "false"],
      ["ClosedX", "false"],
      ["No status", "false"],
    ],
  );
  await act(async () => {
    radios()[2].dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
  await settle();
  assert.deepEqual(calls, ["done"]);
});

test("hotkey inside the open menu sets the state and closes the menu", async () => {
  await render({ view: view(), actions: actions() });
  await openWithKeyboard();
  const menu = document.querySelector('[data-testid="thread-status-menu"]');
  assert.ok(menu);
  await key(radios()[0], "x");
  assert.deepEqual(calls, ["closed"]);
  assert.equal(
    document.querySelector('[data-testid="thread-status-menu"]'),
    null,
  );
});

test("modified hotkeys are ignored (Shift, Ctrl, Meta, Alt)", async () => {
  await render({ view: view(), actions: actions() });
  await openWithKeyboard();
  for (const modifier of ["shiftKey", "ctrlKey", "metaKey", "altKey"])
    await key(radios()[0], "d", { [modifier]: true });
  assert.deepEqual(calls, []);
});

test("history lists newest first with concurrent and replaced rows", async () => {
  const history = [
    entry(1, { status: "done", superseded: true, pubkey: ME }),
    entry(2, { status: "open", conflict: true }),
    entry(3, { status: "done", conflict: true, pubkey: BRIDGE_STATUS_SIGNER }),
  ];
  await render({
    view: view({ status: "done", turn: [], conflict: true, history }),
    actions: actions(),
  });
  await openWithKeyboard();
  const rows = [
    ...document.querySelectorAll('[data-testid="thread-status-history"] li'),
  ].map((li) => li.textContent.split(" · ")[0]);
  assert.deepEqual(rows, [
    "Paseo agent set Done (concurrent)",
    "Nora set Open (concurrent)",
    "You set Done (replaced)",
  ]);
});

test("pending and error states are announced", async () => {
  const container = await render({
    view: view(),
    actions: actions({ pending: "done", error: "Relay rejected the event." }),
  });
  assert.equal(
    container.querySelector('[role="alert"]').textContent,
    "Relay rejected the event.",
  );
  assert.ok(
    [...container.querySelectorAll('[role="status"]')].some(
      (node) => node.textContent === "Saving…",
    ),
  );
});

test("summary names the bridge turn and the display-only agent", () => {
  assert.equal(
    threadStatusSummary(
      { status: "in-progress", turn: [BRIDGE_STATUS_SIGNER], agent: null },
      ME,
      profiles,
    ),
    "In progress · Paseo agent",
  );
  assert.equal(
    threadStatusSummary(
      { status: "in-progress", turn: [BRIDGE_STATUS_SIGNER], agent: "sol" },
      ME,
      profiles,
    ),
    "In progress · Paseo · sol is working on it",
  );
  assert.equal(
    threadStatusSummary({ status: "open", turn: [NORA] }, ME, profiles),
    "Open · waiting on Nora",
  );
});

test("threadStatusHotkey: plain O/P/D/X only, not in editable targets or on repeat", () => {
  const base = {
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    repeat: false,
    target: null,
  };
  assert.equal(threadStatusHotkey({ ...base, key: "o" }), "open");
  assert.equal(threadStatusHotkey({ ...base, key: "p" }), "in-progress");
  assert.equal(threadStatusHotkey({ ...base, key: "d" }), "done");
  assert.equal(threadStatusHotkey({ ...base, key: "x" }), "closed");
  assert.equal(threadStatusHotkey({ ...base, key: "D" }), null);
  assert.equal(threadStatusHotkey({ ...base, key: "d", repeat: true }), null);
  const input = document.createElement("textarea");
  assert.equal(threadStatusHotkey({ ...base, key: "d", target: input }), null);
});

test("nextThreadStatusTurn: in-progress claims for the viewer, open keeps waiting-on", () => {
  assert.deepEqual(nextThreadStatusTurn("in-progress", undefined, ME), [ME]);
  assert.deepEqual(
    nextThreadStatusTurn(
      "in-progress",
      view({ status: "in-progress", turn: [NORA] }),
      ME,
    ),
    [NORA],
  );
  assert.deepEqual(nextThreadStatusTurn("open", view({ turn: [NORA] }), ME), [
    NORA,
  ]);
  assert.deepEqual(
    nextThreadStatusTurn("open", view({ status: "done", turn: [] }), ME),
    [],
  );
  assert.deepEqual(nextThreadStatusTurn("done", view(), ME), []);
});
