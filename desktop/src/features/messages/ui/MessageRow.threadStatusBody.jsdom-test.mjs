import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

// Regression (11.8 gate, send-to-thread.spec.ts:334): the thread status
// control rendered INSIDE data-testid="message-body", so every accepted root's
// body text became "<body>Set status" and exact-body locators lost the row.
// Status UI must sit outside the message body on the real production row.
// Router navigation is unrelated leaf wiring here; every navigator is a no-op.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/app/navigation/useAppNavigation")
      return { shortCircuit: true, url: "status-body-test:navigation" };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === "status-body-test:navigation")
      return {
        shortCircuit: true,
        format: "module",
        source:
          "export const useAppNavigation=()=>new Proxy({},{get:()=>()=>{}});",
      };
    return next(url, context);
  },
});
const tauriMock = {
  invoke: () => Promise.resolve(null),
  transformCallback: () => Math.random(),
};
globalThis.__TAURI_INTERNALS__ = tauriMock;
globalThis.window.__TAURI_INTERNALS__ = tauriMock;
const { MessageRow } = await import("./MessageRow.tsx");
const { CommunitiesProvider } = await import(
  "../../communities/useCommunities.tsx"
);
const { ThreadStatusWritableContext } = await import(
  "./useThreadStatusActions.ts"
);
const { TooltipProvider } = await import("@/shared/ui/tooltip");

const hex = (c) => c.repeat(64);
const BODY = "A separate announcement";

function message(overrides = {}) {
  return {
    id: hex("a"),
    renderKey: hex("a"),
    pubkey: hex("b"),
    author: "Nora",
    avatarUrl: null,
    role: undefined,
    time: "now",
    createdAt: 1_700_000_000,
    body: BODY,
    depth: 0,
    accent: false,
    pending: false,
    edited: false,
    kind: 9,
    tags: [["h", "channel-under-test"]],
    reactions: [],
    ...overrides,
  };
}

async function renderRow(msg, writable = true) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, enabled: false } },
  });
  await act(async () =>
    root.render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(
          CommunitiesProvider,
          null,
          React.createElement(
            TooltipProvider,
            null,
            React.createElement(
              ThreadStatusWritableContext.Provider,
              { value: writable },
              React.createElement(MessageRow, {
                channelId: "channel-under-test",
                currentPubkey: hex("c"),
                message: msg,
              }),
            ),
          ),
        ),
      ),
    ),
  );
  return {
    host,
    cleanup: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    },
  };
}

const entry = (n) => ({
  id: n.toString(16).padStart(64, "0"),
  pubkey: hex("d"),
  createdAt: 1_700_000_100 + n,
  status: "open",
  prev: "none",
  turn: [],
  reason: null,
  source: null,
  evidence: null,
  agent: null,
  conflict: false,
  superseded: false,
});

for (const [name, msg, writable] of [
  ["untracked root with write access", message(), true],
  [
    "root with a status pill",
    message({
      threadStatus: {
        status: "open",
        turn: [],
        agent: null,
        conflict: true,
        effectiveEventId: entry(1).id,
        history: [entry(1)],
      },
    }),
    false,
  ],
]) {
  test(`message-body text is exactly the message (${name})`, async () => {
    const { host, cleanup } = await renderRow(msg, writable);
    try {
      const bodies = host.querySelectorAll('[data-testid="message-body"]');
      assert.equal(bodies.length, 1);
      assert.equal(bodies[0].textContent, BODY);
      // The status UI still renders for the row, just not inside the body.
      assert.equal(
        host.querySelectorAll('[data-testid="thread-status"]').length,
        1,
      );
      assert.equal(
        bodies[0].querySelector('[data-testid="thread-status"]'),
        null,
      );
    } finally {
      await cleanup();
    }
  });
}

// buzz-lanes-wnm: label chips and reaction pills are row chrome too; the
// body's text must stay the message text for labelled or reacted messages.
test("message-body text is exactly the message with a label chip and a reaction", async () => {
  const msg = message({
    textLabels: [
      {
        id: hex("e"),
        targetId: hex("a"),
        signerPubkey: hex("b"),
        signerRole: "author",
        text: "Draft, don't act yet",
        code: "user.draft",
        severity: "info",
        reason: null,
        action: null,
        createdAt: 1_700_000_050,
      },
    ],
    reactions: [
      {
        emoji: "\u{1F44D}",
        count: 1,
        reactedByCurrentUser: false,
        users: [{ pubkey: hex("d"), displayName: "Bob", avatarUrl: null }],
      },
    ],
  });
  const { host, cleanup } = await renderRow(msg, false);
  try {
    const body = host.querySelector('[data-testid="message-body"]');
    assert.equal(body.textContent, BODY);
    const chip = host.querySelector('[data-testid="message-text-label"]');
    assert.ok(chip, "label chip still renders on the row");
    assert.equal(body.contains(chip), false);
    const pill = host.querySelector('[data-testid="message-reactions"]');
    assert.ok(
      pill?.textContent.includes("\u{1F44D}"),
      "reaction pill still renders on the row",
    );
    assert.equal(body.contains(pill), false);
    // Visual order is unchanged: body, then label chips, then reactions.
    assert.ok(
      body.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    assert.ok(
      chip.compareDocumentPosition(pill) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
  } finally {
    await cleanup();
  }
});
