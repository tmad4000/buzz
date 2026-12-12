import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const reactURL = new URL(
  "../../../../node_modules/react/index.js",
  import.meta.url,
).href;
const modules = {
  "./useInlineThreadWindow":
    "export const useInlineThreadWindow=(_c,root)=>globalThis.__expandAll.queryFor(root);",
  "@/features/channels/hooks":
    "export const useChannelMembersQuery=()=>({data:[]});",
  "@/features/channels/useMessageEventProfilePubkeys":
    "export const useMessageEventProfilePubkeys=()=>[];",
  "@/features/moderation/hooks":
    "export const useRelaySelfQuery=()=>({data:undefined});",
  "@/features/profile/hooks":
    "export const useUsersBatchQuery=()=>({data:{profiles:{}}});",
  // Records every deliberate-reveal bound: expanding must never set one.
  "@/features/messages/ui/useVisibleThreadReplies":
    "export const useVisibleThreadReplies=(_r,_m,_o,_c,_s,options)=>{globalThis.__expandAll.revealedAt.push(options.revealedAt)};export const revealBound=()=>1;",
  "@/shared/hooks/use-mobile":
    "export const useIsMobile=()=>globalThis.__expandAll.mobile;",
  "@/features/messages/ui/MessageComposer":
    "export const MessageComposer=()=>null;",
  "@/features/messages/ui/MessageThreadRow":
    'export const MessageThreadRow=({message})=>React.createElement("div",{"data-message-id":message.id},message.body);',
  "@/features/messages/ui/MessageThreadSummaryRow":
    'export const MessageThreadSummaryRow=({message,expanded,onOpenThread})=>React.createElement("button",{"data-thread-head-id":message.id,"aria-expanded":expanded,onClick:()=>onOpenThread(message)},"Replies");',
  // 11.8 train: split grouping renders parts via SplitPartRows (-> MessageRow); not under test here.
  "@/features/messages/ui/SplitPartRows":
    "export const SplitPartRows=()=>null;",
  "@/features/messages/ui/MessageThreadReplyState":
    "export const ThreadRepliesErrorCard=()=>null;",
};
registerHooks({
  resolve(s, c, n) {
    return modules[s]
      ? {
          shortCircuit: true,
          url: `expand-all-fixture:${encodeURIComponent(s)}`,
        }
      : n(s, c);
  },
  load(u, c, n) {
    return u.startsWith("expand-all-fixture:")
      ? {
          shortCircuit: true,
          format: "module",
          source: `import React from ${JSON.stringify(reactURL)};${modules[decodeURIComponent(u.slice(19))]}`,
        }
      : n(u, c);
  },
});

const viewer = "a".repeat(64);
const other = "b".repeat(64);
const hex = (n) => n.toString(16).padStart(64, "0");
const rootId = hex(1);
const reply = (n, parent = rootId) => ({
  id: hex(100 + n),
  pubkey: other,
  content: `Reply ${n}`,
  kind: 9,
  created_at: 1000 + n,
  tags: [
    ["e", rootId, "", "root"],
    ["e", parent, "", "reply"],
  ],
});

async function mount() {
  localStorage.clear();
  const { threadDisplayKey } = await import("../lib/threadDisplayPolicy.ts");
  localStorage.setItem(
    threadDisplayKey(null, viewer),
    JSON.stringify({ channels: "expanded", replies: "expanded" }),
  );
  const fixture = {
    query: null,
    fetches: 0,
    revealedAt: [],
    mobile: false,
    summaryCount: 50,
  };
  globalThis.__expandAll = fixture;
  fixture.setPages = (pages, { more, fetching = false }) => {
    fixture.query = {
      data: { pages: pages.map((events) => ({ events, nextCursor: null })) },
      hasNextPage: more,
      isPending: false,
      isError: false,
      isFetching: fetching,
      isFetchingNextPage: fetching,
      fetchNextPage: fixture.fetchNextPage,
      refetch: async () => {},
    };
  };
  // A second thread gets the same replies under its own root and ids.
  fixture.queryFor = (root) =>
    root === rootId
      ? fixture.query
      : {
          ...fixture.query,
          data: {
            pages: fixture.query.data.pages.map((page) => ({
              ...page,
              events: page.events.map((event) => ({
                ...event,
                id: `f${event.id.slice(1)}`,
                tags: [
                  ["e", root, "", "root"],
                  ["e", root, "", "reply"],
                ],
              })),
            })),
          },
        };
  fixture.fetchNextPage = async () => {
    fixture.fetches++;
  };
  const { InlineAutoExpansionProvider } = await import(
    "./InlineAutoExpansion.tsx"
  );
  const { InlineChannelThread } = await import(
    "../../channels/ui/InlineChannelThread.tsx"
  );
  const node = document.createElement("div");
  document.body.append(node);
  const reactRoot = createRoot(node);
  const client = new QueryClient();
  const render = async (shown = true, rootKey = rootId) =>
    act(() =>
      reactRoot.render(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(
            InlineAutoExpansionProvider,
            { scope: "visit", currentPubkey: viewer },
            shown
              ? React.createElement(InlineChannelThread, {
                  channel: {
                    id: "channel",
                    name: "test",
                    channelType: "stream",
                  },
                  currentPubkey: viewer,
                  root: {
                    id: rootKey,
                    rootId: rootKey,
                    parentId: null,
                    pubkey: other,
                    createdAt: 900,
                    body: "Root",
                    author: "Alex",
                    time: "now",
                    depth: 0,
                    kind: 9,
                  },
                  summary: {
                    threadHeadId: rootKey,
                    replyCount: fixture.summaryCount,
                    lastReplyAt: 2000,
                    participants: [],
                  },
                  disabled: false,
                  isSending: false,
                  onOpenThread: () => {},
                  onSend: async () => {},
                })
              : null,
          ),
        ),
      ),
    );
  const rows = () =>
    node.querySelectorAll(
      '[data-testid="inline-thread-replies"] [data-message-id]',
    ).length;
  const toggle = () =>
    node.querySelector('[data-testid="inline-thread-expand-all"]');
  const hidden = () =>
    node.querySelector('[data-testid="inline-thread-hidden-count"]')
      ?.textContent;
  const progress = () =>
    node.querySelector('[data-testid="inline-thread-load-progress"]')
      ?.textContent;
  const cleanup = async () => {
    await act(() => reactRoot.unmount());
    client.clear();
    node.remove();
    delete globalThis.__expandAll;
  };
  return { fixture, node, render, rows, toggle, hidden, progress, cleanup };
}

const first = Array.from({ length: 20 }, (_, i) => reply(i));
const second = Array.from({ length: 20 }, (_, i) => reply(20 + i));
const third = Array.from({ length: 10 }, (_, i) => reply(40 + i));

test("the pager labels hidden replies from the relay total and expands everything in one action", async () => {
  const t = await mount();
  try {
    t.fixture.setPages([first], { more: true });
    await t.render();
    assert.equal(t.rows(), 8);
    assert.equal(t.hidden(), "42 more replies");
    const button = t.toggle();
    assert.equal(button.tagName, "BUTTON", "native button: Enter/Space work");
    assert.equal(button.type, "button");
    assert.equal(button.textContent, "Show all 50 replies");
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.match(button.getAttribute("aria-label"), /^Show all 50 replies\b/);
    assert.match(button.getAttribute("aria-label"), /42 more replies/);
    assert.equal(
      [...t.node.querySelectorAll("button")].some(
        (b) => b.textContent === "More replies",
      ),
      false,
      "no bare label",
    );

    button.focus();
    await act(() => button.click());
    assert.equal(t.fixture.fetches, 1, "the next page loads in the background");
    assert.equal(t.rows(), 20, "everything loaded so far shows at once");
    assert.equal(t.toggle(), button, "the same control stays mounted");
    assert.equal(document.activeElement, button, "focus stays on the control");
    assert.equal(button.textContent, "Collapse");
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.equal(t.progress(), "Loading 20 of 50…");

    t.fixture.setPages([first], { more: true, fetching: true });
    await t.render();
    assert.equal(t.fixture.fetches, 1, "no overlapping page requests");
    t.fixture.setPages([first, second], { more: true });
    await t.render();
    assert.equal(t.fixture.fetches, 2, "loading continues page after page");
    assert.equal(t.rows(), 40);
    assert.equal(t.progress(), "Loading 40 of 50…");
    t.fixture.setPages([first, second, third], { more: false });
    await t.render();
    assert.equal(t.fixture.fetches, 2);
    assert.equal(t.rows(), 50, "expand-all reaches the full count");
    assert.equal(t.progress(), undefined);
    assert.equal(t.toggle().textContent, "Collapse");

    assert.ok(
      t.fixture.revealedAt.every((at) => at === null),
      "expanding never acknowledges replies",
    );

    await act(() => t.toggle().click());
    assert.equal(t.rows(), 8, "Collapse returns to the preview");
    assert.equal(t.hidden(), "42 more replies");
    assert.equal(document.activeElement, t.toggle());
  } finally {
    await t.cleanup();
  }
});

test("loading continues when a page lands without an intermediate fetching render", async () => {
  const t = await mount();
  try {
    t.fixture.setPages([first], { more: true });
    await t.render();
    await act(() => t.toggle().click());
    assert.equal(t.fixture.fetches, 1);
    // The next page arrives with no "fetching" render in between.
    t.fixture.setPages([first, second], { more: true });
    await t.render();
    assert.equal(t.fixture.fetches, 2, "the third page is requested");
    t.fixture.setPages([first, second, third], { more: false });
    await t.render();
    assert.equal(t.rows(), 50);
    await act(() => t.toggle().click()); // leave the session state collapsed
  } finally {
    await t.cleanup();
  }
});

test("Collapse cancels further loading", async () => {
  const t = await mount();
  try {
    t.fixture.summaryCount = 312;
    t.fixture.setPages([first], { more: true });
    await t.render();
    assert.equal(t.toggle().textContent, "Show all 312 replies");
    await act(() => t.toggle().click());
    assert.equal(t.fixture.fetches, 1);
    assert.equal(t.progress(), "Loading 20 of 312…");
    t.fixture.setPages([first], { more: true, fetching: true });
    await t.render();
    await act(() => t.toggle().click());
    assert.equal(t.toggle().textContent, "Show all 312 replies");
    t.fixture.setPages([first, second], { more: true });
    await t.render();
    assert.equal(t.fixture.fetches, 1, "no page is requested after Collapse");
    assert.equal(t.rows(), 8);
    assert.equal(t.hidden(), "304 more replies");
  } finally {
    await t.cleanup();
  }
});

test("expand-all is remembered per thread for the session and survives remounts", async () => {
  const t = await mount();
  try {
    t.fixture.setPages([first], { more: false });
    t.fixture.summaryCount = 20;
    await t.render();
    assert.equal(t.rows(), 8);
    assert.equal(t.hidden(), "12 more replies");
    await act(() => t.toggle().click());
    assert.equal(t.rows(), 20);
    await t.render(false);
    await t.render();
    assert.equal(
      t.rows(),
      20,
      "a remount (virtualizer eviction) stays expanded",
    );
    assert.equal(t.toggle().textContent, "Collapse");
    await t.render(true, hex(2));
    assert.equal(t.rows(), 8, "another thread keeps its own state");
    await t.render();
    assert.equal(t.rows(), 20);
    await act(() => t.toggle().click());
    await t.render(false);
    await t.render();
    assert.equal(t.rows(), 8, "a collapse is remembered too");
  } finally {
    await t.cleanup();
  }
});

test("mobile shows a smaller preview with the same labels", async () => {
  const t = await mount();
  try {
    t.fixture.mobile = true;
    t.fixture.summaryCount = 5; // stale: below what's already loaded
    t.fixture.setPages([first], { more: true });
    await t.render();
    assert.equal(t.rows(), 4);
    assert.equal(t.hidden(), "16+ more replies");
    assert.equal(t.toggle().textContent, "Show all 20+ replies");
  } finally {
    await t.cleanup();
  }
});

test("Show all opens nested branches for the view without changing saved branch choices", async () => {
  const t = await mount();
  try {
    const { threadExpansionKey } = await import(
      "../lib/threadExpansionStorage.ts"
    );
    const parent = reply(0);
    const nested = [reply(50, parent.id), reply(51, parent.id)];
    const top = Array.from({ length: 10 }, (_, i) => reply(i));
    t.fixture.summaryCount = 13; // one more reply than loaded: incomplete
    t.fixture.setPages([[...top, ...nested]], { more: true });
    await t.render();
    const branch = () =>
      t.node.querySelector(
        `[data-testid="inline-branch-toggle"][data-thread-head-id="${parent.id}"]`,
      );
    if (branch().getAttribute("aria-expanded") === "true")
      await act(() => branch().click());
    assert.equal(branch().getAttribute("aria-expanded"), "false");
    assert.equal(
      branch().textContent,
      "2+ replies",
      "lower bound until complete",
    );
    const key = threadExpansionKey(null, viewer, "channel", rootId);
    const saved = localStorage.getItem(key);
    assert.equal(t.rows(), 8);

    await act(() => t.toggle().click());
    assert.equal(t.rows(), 12, "every loaded reply, nested ones included");
    assert.equal(branch().getAttribute("aria-expanded"), "true");
    await act(() => branch().click());
    assert.equal(t.rows(), 10, "a branch can still be closed while expanded");
    assert.equal(branch().textContent, "2+ replies");
    await act(() => branch().click());
    assert.equal(t.rows(), 12);
    assert.equal(localStorage.getItem(key), saved, "saved choices untouched");

    await act(() => t.toggle().click());
    assert.equal(branch().getAttribute("aria-expanded"), "false");
    assert.equal(t.rows(), 8, "Collapse restores the saved branch choice");
  } finally {
    await t.cleanup();
  }
});
