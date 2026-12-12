import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, beforeEach, test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const reactURL = new URL(
  "../../../../node_modules/react/index.js",
  import.meta.url,
).href;
const passthrough =
  "const strip=(p,keys)=>{const o={...p};for(const k of keys)delete o[k];return o;};";
const modules = {
  "@/app/navigation/useAppNavigation":
    "export const useAppNavigation=()=>({goChannel:(...args)=>{globalThis.__nav.push(args);return Promise.resolve(true);}});",
  "@tanstack/react-router":
    "export const useLocation=({select})=>select(globalThis.__location);",
  "@/features/communities/useCommunities":
    'export const useOptionalActiveCommunity=()=>({relayUrl:"wss://relay.test"});',
  "@/shared/api/hooks":
    'export const useIdentityQuery=()=>({data:{pubkey:"me"}});',
  "@/shared/api/relayClient":
    "export const relayClient={subscribeLive:(filter,onEvent)=>{globalThis.__subs.push({filter,onEvent});return Promise.resolve(async()=>{globalThis.__disposed.push(filter);});}};",
  sonner:
    "export const toast={success:(m,o)=>globalThis.__toasts.push(['success',m,o]),error:(m,o)=>globalThis.__toasts.push(['error',m,o])};",
  "@/features/sidebar/ui/CustomChannelSection":
    'export const ChannelSectionHeader=({title,testId,onToggleCollapsed,isCollapsed,contentId})=>React.createElement("button",{type:"button","data-testid":testId+"-section-label","aria-expanded":!isCollapsed,"aria-controls":contentId,onClick:onToggleCollapsed},title);',
  "@/shared/ui/sidebar": `${passthrough}
const el=(tag,extra={})=>React.forwardRef((p,ref)=>React.createElement(tag,{ref,...extra,...strip(p,["isActive","showOnHover","asChild","tooltip"])}));
export const SidebarGroup=el("div",{"data-sidebar":"group"});export const SidebarGroupContent=el("div");
export const SidebarMenu=el("ul");export const SidebarMenuItem=el("li");
export const SidebarMenuButton=el("button");export const SidebarMenuAction=el("button");`,
  "@/shared/ui/context-menu":
    "export const ContextMenu=({children})=>children;export const ContextMenuTrigger=({children})=>children;export const ContextMenuContent=()=>null;export const ContextMenuItem=()=>null;export const ContextMenuSeparator=()=>null;",
  "@/shared/ui/dropdown-menu":
    'export const DropdownMenuItem=({onSelect,children,...p})=>React.createElement("button",{type:"button","data-testid":p["data-testid"],onClick:onSelect},children);',
  "@/shared/ui/tooltip":
    "export const Tooltip=({children})=>children;export const TooltipTrigger=({children})=>children;export const TooltipContent=()=>null;",
  "@/shared/ui/button": `${passthrough}export const Button=React.forwardRef((p,ref)=>React.createElement("button",{ref,...strip(p,["variant","size","asChild"])}));`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (modules[specifier])
      return {
        shortCircuit: true,
        url: `pins-fixture:${encodeURIComponent(specifier)}`,
      };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith("pins-fixture:"))
      return {
        shortCircuit: true,
        format: "module",
        source: `import React from ${JSON.stringify(reactURL)};${modules[decodeURIComponent(url.slice(13))]}`,
      };
    return next(url, context);
  },
});

const { SidebarThreadsSection } = await import("./SidebarThreadsSection.tsx");
const { canPinThreadRoot, ThreadSidebarPinButton, ThreadSidebarPinMenuItem } =
  await import("./ThreadSidebarPinActions.tsx");
const { sidebarThreadPinsKey } = await import("../lib/sidebarThreadPins.ts");

const KEY = sidebarThreadPinsKey("wss://relay.test", "me");
const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);
const CHANNELS = [
  { id: "chan-1", name: "general" },
  { id: "chan-2", name: "random" },
];

let container;
let root;
let queryClient;
beforeEach(() => {
  globalThis.__nav = [];
  globalThis.__subs = [];
  globalThis.__disposed = [];
  globalThis.__toasts = [];
  globalThis.__location = { pathname: "/", search: {} };
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  queryClient = new QueryClient();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "[]");
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));
async function render(element) {
  await act(async () =>
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        element,
      ),
    ),
  );
  await flush();
}
const row = (id) =>
  container.querySelector(`button[data-thread-pin-id="${id}"]`);
function key(target, init) {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}
function summary(channelId, rootId, descendantCount, createdAt) {
  const sub = globalThis.__subs.find(
    (item) => item.filter["#h"][0] === channelId,
  );
  sub.onEvent({
    id: `${rootId.slice(0, 8)}-${createdAt}`,
    kind: 39005,
    created_at: createdAt,
    pubkey: "relay",
    sig: "",
    tags: [
      ["e", rootId],
      ["d", rootId],
      ["h", channelId],
    ],
    content: JSON.stringify({
      reply_count: descendantCount,
      descendant_count: descendantCount,
      last_reply_at: createdAt,
      participants: [],
    }),
  });
}

test("sidebar Threads: open, live unread count, and seen only while open", async () => {
  localStorage.setItem(
    KEY,
    JSON.stringify([
      { id: A, channelId: "chan-1", title: "Launch plan", seen: 1, known: 1 },
      {
        id: B,
        channelId: "chan-2",
        title: "Bug triage",
        seen: null,
        known: null,
      },
    ]),
  );
  await render(
    React.createElement(SidebarThreadsSection, { channels: CHANNELS }),
  );

  assert.match(container.textContent, /Threads/);
  assert.match(row(A).textContent, /Launch plan.*#general/);
  assert.match(row(B).textContent, /Bug triage.*#random/);
  // One live summary subscription per pinned channel, kind 39005 only.
  assert.deepEqual(
    globalThis.__subs.map((sub) => [sub.filter.kinds, sub.filter["#h"]]),
    [
      [[39005], ["chan-1"]],
      [[39005], ["chan-2"]],
    ],
  );

  // Pointer: open the full-thread view in its channel.
  await act(async () => row(A).click());
  assert.deepEqual(globalThis.__nav, [["chan-1", { thread: A }]]);

  // A live summary raises the unread count; nothing is marked read.
  await act(async () => summary("chan-1", A, 4, 100));
  const badge = container.querySelector(
    `[data-testid="pinned-thread-unread-${A}"]`,
  );
  assert.equal(badge?.textContent, "3");
  assert.equal(badge.getAttribute("aria-hidden"), "true");
  const described = document.getElementById(
    row(A).getAttribute("aria-describedby"),
  );
  assert.equal(described?.textContent, "3 new replies");
  assert.equal(stored()[0].seen, 1);
  // Summaries for roots that are not pinned are ignored.
  await act(async () => summary("chan-1", C, 9, 101));
  assert.equal(stored().length, 2);

  // First observation of an unknown pin is its baseline (no stale unread).
  await act(async () => summary("chan-2", B, 2, 102));
  assert.equal(
    container.querySelector(`[data-testid="pinned-thread-unread-${B}"]`),
    null,
  );

  // Viewing the thread (route) catches the pin's own baseline up.
  globalThis.__location = {
    pathname: "/channels/chan-1",
    search: { thread: A },
  };
  await render(
    React.createElement(SidebarThreadsSection, { channels: CHANNELS }),
  );
  assert.equal(
    container.querySelector(`[data-testid="pinned-thread-unread-${A}"]`),
    null,
  );
  assert.equal(row(A).getAttribute("aria-current"), "page");
  assert.deepEqual([stored()[0].seen, stored()[0].known], [4, 4]);
  // While open, new replies stay seen.
  await act(async () => summary("chan-1", A, 5, 103));
  assert.deepEqual([stored()[0].seen, stored()[0].known], [5, 5]);

  // A stale cached window (root row without a summary = 0) cannot drag the
  // count down: after leaving, one more live reply shows exactly 1.
  queryClient.setQueryData(["channel-window", "chan-1"], {
    pages: [
      {
        startCursor: null,
        rows: [{ event: { id: A }, thread: null }],
        aux: [],
        nextCursor: null,
        hasMore: false,
      },
    ],
    liveOverlay: [],
    liveAux: [],
    liveSummaries: {},
  });
  await flush();
  assert.deepEqual([stored()[0].seen, stored()[0].known], [5, 5]);
  globalThis.__location = { pathname: "/channels/chan-2", search: {} };
  await render(
    React.createElement(SidebarThreadsSection, { channels: CHANNELS }),
  );
  await act(async () => summary("chan-1", A, 6, 104));
  assert.equal(
    container.querySelector(`[data-testid="pinned-thread-unread-${A}"]`)
      ?.textContent,
    "1",
  );
});

test("sidebar Threads keyboard: F2 rename, Alt+arrows reorder, Delete unpins; pointer unpin", async () => {
  localStorage.setItem(
    KEY,
    JSON.stringify(
      [A, B, C].map((id, index) => ({
        id,
        channelId: "chan-1",
        title: `Thread ${index + 1}`,
        seen: 0,
        known: 0,
      })),
    ),
  );
  await render(
    React.createElement(SidebarThreadsSection, { channels: CHANNELS }),
  );

  // F2 opens inline rename; Escape cancels without saving.
  await act(async () => key(row(B), { key: "F2" }));
  let input = container.querySelector(
    '[data-testid="pinned-thread-rename-input"]',
  );
  assert.equal(
    input.getAttribute("aria-label"),
    "Rename pinned thread Thread 2",
  );
  await act(async () => key(input, { key: "Escape" }));
  await flush();
  assert.equal(stored()[1].customTitle, undefined);
  assert.equal(document.activeElement, row(B));

  // F2, type, Enter saves locally and returns focus to the row.
  await act(async () => key(row(B), { key: "F2" }));
  input = container.querySelector('[data-testid="pinned-thread-rename-input"]');
  input.value = "Release tab";
  await act(async () => key(input, { key: "Enter" }));
  await flush();
  assert.equal(stored()[1].customTitle, "Release tab");
  assert.equal(stored()[1].title, "Thread 2");
  assert.match(row(B).textContent, /Release tab/);
  assert.equal(document.activeElement, row(B));

  // Alt+ArrowDown moves and keeps focus on the moved row; persisted order.
  row(A).focus();
  const moved = await act(async () =>
    key(row(A), { key: "ArrowDown", altKey: true }),
  );
  await flush();
  assert.deepEqual(
    stored().map((pin) => pin.id),
    [B, A, C],
  );
  assert.equal(document.activeElement, row(A));
  // Shift+Alt and modifier variants do not move; the top row cannot move up.
  await act(async () =>
    key(row(A), { key: "ArrowDown", altKey: true, shiftKey: true }),
  );
  await act(async () => key(row(B), { key: "ArrowUp", altKey: true }));
  await flush();
  assert.deepEqual(
    stored().map((pin) => pin.id),
    [B, A, C],
  );
  await act(async () => key(row(C), { key: "ArrowUp", altKey: true }));
  await flush();
  assert.deepEqual(
    stored().map((pin) => pin.id),
    [B, C, A],
  );
  void moved;

  // Delete unpins and moves focus to the neighbour; Shift+Delete does not.
  await act(async () => key(row(C), { key: "Delete", shiftKey: true }));
  assert.equal(stored().length, 3);
  await act(async () => key(row(C), { key: "Delete" }));
  await flush();
  assert.deepEqual(
    stored().map((pin) => pin.id),
    [B, A],
  );
  assert.equal(document.activeElement, row(A));
  // Undo puts the same pin (title, position) back; a second undo is a no-op.
  const [, message, options] = globalThis.__toasts.at(-1);
  assert.equal(message, "Unpinned Thread 3");
  assert.equal(options.action.label, "Undo");
  await act(async () => options.action.onClick());
  await act(async () => options.action.onClick());
  assert.deepEqual(
    stored().map((pin) => pin.id),
    [B, C, A],
  );
  await act(async () => key(row(C), { key: "Delete" }));
  await flush();

  // Pointer unpin button; its name says what it removes.
  const unpinButton = container.querySelector(
    `[data-testid="pinned-thread-unpin-${A}"]`,
  );
  assert.equal(
    unpinButton.getAttribute("aria-label"),
    "Unpin Thread 1 from sidebar",
  );
  await act(async () => unpinButton.click());
  assert.deepEqual(
    stored().map((pin) => pin.id),
    [B],
  );
  // Unpinning only removed local references: no navigation, no relay writes.
  assert.deepEqual(globalThis.__nav, []);

  // Removing the last pin hides the section and releases its subscriptions.
  await act(async () => key(row(B), { key: "Backspace" }));
  await flush();
  assert.equal(container.textContent, "");
  assert.ok(globalThis.__disposed.length >= 1);
});

const rootMessage = {
  id: A,
  body: "\n# Ship 11.8\nmore detail",
  depth: 0,
  createdAt: 1,
  author: "a",
  time: "",
};

test("pin actions: root-only, header toggle, Ctrl+Shift+P hotkey and menu item", async () => {
  assert.equal(canPinThreadRoot(rootMessage), true);
  assert.equal(canPinThreadRoot({ ...rootMessage, pending: true }), false);
  assert.equal(
    canPinThreadRoot({ ...rootMessage, parentId: B, rootId: B, depth: 1 }),
    false,
  );
  assert.equal(canPinThreadRoot({ ...rootMessage, id: "optimistic-1" }), false);

  // The pin baseline comes from the cached window summary when present.
  queryClient.setQueryData(["channel-window", "chan-1"], {
    pages: [
      {
        startCursor: null,
        rows: [
          {
            event: { id: A },
            thread: {
              descendantCount: 7,
              replyCount: 7,
              lastReplyAt: 1,
              participantPubkeys: [],
            },
          },
        ],
        aux: [],
        nextCursor: null,
        hasMore: false,
      },
    ],
    liveOverlay: [],
    liveAux: [],
    liveSummaries: {},
  });
  await render(
    React.createElement(ThreadSidebarPinButton, {
      channelId: "chan-1",
      threadHead: rootMessage,
    }),
  );
  const toggle = () =>
    container.querySelector('[data-testid="thread-sidebar-pin-toggle"]');
  assert.equal(toggle().getAttribute("aria-label"), "Pin thread to sidebar");
  assert.equal(toggle().getAttribute("aria-pressed"), "false");

  // Hotkey variants that must not fire: Alt, auto-repeat, already handled.
  key(window, {
    key: "P",
    code: "KeyP",
    ctrlKey: true,
    shiftKey: true,
    altKey: true,
  });
  key(window, {
    key: "P",
    code: "KeyP",
    ctrlKey: true,
    shiftKey: true,
    repeat: true,
  });
  const handled = new KeyboardEvent("keydown", {
    key: "P",
    code: "KeyP",
    ctrlKey: true,
    shiftKey: true,
    cancelable: true,
  });
  handled.preventDefault();
  window.dispatchEvent(handled);
  key(window, { key: "p", code: "KeyP", ctrlKey: true });
  assert.deepEqual(stored(), []);

  // Hotkey pins, with the root's first line as title and no unread.
  let event;
  await act(async () => {
    event = key(window, {
      key: "P",
      code: "KeyP",
      ctrlKey: true,
      shiftKey: true,
    });
  });
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(stored(), [
    { id: A, channelId: "chan-1", title: "Ship 11.8", seen: 7, known: 7 },
  ]);
  assert.equal(toggle().getAttribute("aria-pressed"), "true");
  assert.equal(toggle().getAttribute("aria-label"), "Pin thread to sidebar");

  // Pointer toggles back off.
  await act(async () => toggle().click());
  assert.deepEqual(stored(), []);

  // Replies have no header toggle.
  await render(
    React.createElement(ThreadSidebarPinButton, {
      channelId: "chan-1",
      threadHead: { ...rootMessage, parentId: B, rootId: B, depth: 1 },
    }),
  );
  assert.equal(toggle(), null);

  // The thread-root menu item pins and then offers unpin.
  await render(
    React.createElement(ThreadSidebarPinMenuItem, {
      channelId: "chan-1",
      message: rootMessage,
    }),
  );
  const item = () =>
    container.querySelector(`[data-testid="sidebar-thread-pin-${A}"]`);
  assert.equal(item().textContent, "Pin thread to sidebar");
  await act(async () => item().click());
  assert.equal(stored().length, 1);
  assert.equal(item().textContent, "Unpin thread from sidebar");
  await act(async () => item().click());
  assert.deepEqual(stored(), []);
  assert.deepEqual(
    globalThis.__toasts.map(([kind]) => kind),
    ["success", "success", "success", "success"],
  );

  // A failed save reports once (no contradictory success) and keeps the pin
  // for this session.
  globalThis.__toasts = [];
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = () => {
    throw new Error("quota");
  };
  try {
    await act(async () => item().click());
  } finally {
    Storage.prototype.setItem = setItem;
  }
  assert.deepEqual(
    globalThis.__toasts.map(([kind]) => kind),
    ["error"],
  );
  assert.equal(item().textContent, "Unpin thread from sidebar");
  assert.deepEqual(stored(), []);
});

test("window counts: page summary, page row without replies, live-only root unknown", async () => {
  const { cachedThreadDescendantCount } = await import(
    "../lib/useSidebarThreadPins.ts"
  );
  const window = (rows, liveOverlay = [], liveSummaries = {}) => ({
    pages: [
      { startCursor: null, rows, aux: [], nextCursor: null, hasMore: false },
    ],
    liveOverlay,
    liveAux: [],
    liveSummaries,
  });
  const summary = (descendantCount) => ({
    descendantCount,
    replyCount: descendantCount,
    lastReplyAt: 1,
    participantPubkeys: [],
  });
  assert.equal(cachedThreadDescendantCount(queryClient, "chan-1", A), null);
  queryClient.setQueryData(
    ["channel-window", "chan-1"],
    window(
      [
        { event: { id: A }, thread: summary(4) },
        { event: { id: B }, thread: null },
      ],
      [{ id: C }],
    ),
  );
  assert.equal(cachedThreadDescendantCount(queryClient, "chan-1", A), 4);
  assert.equal(cachedThreadDescendantCount(queryClient, "chan-1", B), 0);
  // Live-only root: unknown, so it can never lower a pin's baseline.
  assert.equal(cachedThreadDescendantCount(queryClient, "chan-1", C), null);
  // A fresher live summary overrides the page summary.
  queryClient.setQueryData(
    ["channel-window", "chan-1"],
    window([{ event: { id: A }, thread: summary(4) }], [], {
      [A]: { summary: summary(6), createdAt: 9 },
    }),
  );
  assert.equal(cachedThreadDescendantCount(queryClient, "chan-1", A), 6);
});
