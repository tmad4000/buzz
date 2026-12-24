import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import React from "react";

import { hydrateChannelHeads } from "./lib/channelHeadCache.ts";
import { persistOfflineQueries } from "./lib/offlineQueryCache.ts";
import {
  saveOffline,
  setOfflineCipher,
} from "../../shared/api/offlineCache.ts";
import { channelMessagesKey } from "./lib/messageQueryKeys.ts";
import { prefetchChannelMessages, useChannelMessagesQuery } from "./hooks.ts";
import {
  CHANNEL_HOVER_PREFETCH_ENABLED,
  CHANNEL_PREFETCH_HOVER_MS,
  useChannelPrefetchIntent,
} from "./useChannelPrefetchIntent.ts";
import { relayClient } from "../../shared/api/relayClient.ts";
import { refreshChannelWindowMessages } from "./lib/projectChannelWindow.ts";
import { isChannelRelayWindowConfirmed } from "./lib/channelTimelineAuthority.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost",
});

function channelNamed(id) {
  return {
    id,
    name: id,
    channelType: "stream",
    visibility: "open",
    description: "",
    topic: null,
    purpose: null,
    memberCount: 1,
    memberPubkeys: [],
    lastMessageAt: null,
    archivedAt: null,
    participants: [],
    participantPubkeys: [],
    isMember: true,
    ttlSeconds: null,
    ttlDeadline: null,
  };
}
const channel = channelNamed("channel-a");

function row(id, createdAt, content) {
  return {
    id: id.repeat(64),
    pubkey: "b".repeat(64),
    created_at: createdAt,
    kind: 40002,
    tags: [["h", channel.id]],
    content,
    sig: "",
  };
}
function bounds(channelId) {
  return {
    id: "d".repeat(64),
    pubkey: "e".repeat(64),
    created_at: 50,
    kind: 39006,
    tags: [
      ["h", channelId],
      ["d", `${channelId}:head`],
    ],
    content: JSON.stringify({ has_more: false, next_cursor: null }),
    sig: "",
  };
}

let windowCalls = 0;
let storeCalls = 0;
let offlineHeadWrites = 0;
/** Head records the offline store would put, in order (saves and touches). */
let offlineHeadPuts = [];
/** The native offline store: `${scope}|${kind}|${id}` → record. */
let offlineRows = new Map();
let windowGate = null;
let windowFails = false;

before(() => {
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    window: dom.window,
  });
});
afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
  onlineManager.setOnline(true);
});
after(() => dom.window.close());

/** A desktop bridge with the head cache on (no offline cache). */
async function install({ offlineCache = false, bootHead = false } = {}) {
  windowCalls = 0;
  storeCalls = 0;
  offlineHeadWrites = 0;
  offlineHeadPuts = [];
  offlineRows = new Map();
  windowGate = null;
  windowFails = false;
  relayClient.connectionStateEmitter.set("connected");
  globalThis.isTauri = true;
  window.localStorage.clear();
  if (offlineCache) {
    // "Keep encrypted messages for offline reading" on.
    window.localStorage.setItem("buzz-offline-cache-v1", "on");
    setOfflineCipher({
      encrypt: async (text) => text,
      decrypt: async (text) => text,
    });
  }
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      if (command === "offline_cache_epoch") return 0;
      if (command === "get_identity") return { pubkey: "f".repeat(64) };
      if (command === "offline_cache_list")
        return [...offlineRows.values()].filter(
          (record) => record.scope === args.scope && record.kind === args.kind,
        );
      if (command === "offline_cache_put") {
        const { record } = args;
        if (record.kind === "head") {
          offlineHeadWrites += 1;
          offlineHeadPuts.push(record);
        }
        offlineRows.set(`${record.scope}|${record.kind}|${record.id}`, record);
        return null;
      }
      if (command === "channel_head_cache_load")
        return bootHead
          ? [
              {
                channelId: channel.id,
                events: [row("a", 30, "saved"), bounds(channel.id)],
                savedAt: 1,
                lastVisitedAt: 1,
              },
            ]
          : [];
      if (command === "channel_head_cache_store") {
        storeCalls += 1;
        return null;
      }
      if (command === "get_channel_window") {
        windowCalls += 1;
        if (windowGate) await windowGate;
        if (windowFails) throw new Error("relay window failed");
        return [row("c", 40, "newest"), bounds(args.channelId)];
      }
      return null;
    },
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await hydrateChannelHeads(client, {
    pubkey: "f".repeat(64),
    relayUrl: "wss://relay",
  });
  return client;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("hovering the channel being read never refetches it over its scrolled-back pages", async () => {
  const client = await install();
  const key = channelMessagesKey(channel.id);
  // The reader scrolled back: an older page plus the newest one are loaded.
  const loaded = [row("a", 10, "older page"), row("c", 40, "newest")];
  client.setQueryData(key, loaded);
  const reading = new QueryObserver(client, { queryKey: key, enabled: false });
  const unsubscribe = reading.subscribe(() => {});
  // More than five minutes in a quiet channel: the query is stale.
  await client.invalidateQueries({ queryKey: key, refetchType: "none" });

  prefetchChannelMessages(client, channel);
  assert.equal(client.getQueryState(key)?.fetchStatus, "idle");
  await settle();
  assert.equal(windowCalls, 0);
  assert.equal(client.getQueryData(key), loaded);
  unsubscribe();
  client.clear();
});

test("an intent prefetch warms the window without marking the channel visited; the visit does", async () => {
  const client = await install();
  const key = channelMessagesKey(channel.id);
  prefetchChannelMessages(client, channel);
  await settle();
  assert.equal(windowCalls, 1);
  assert.equal(client.getQueryState(key)?.error?.message, undefined);
  assert.equal(client.getQueryData(key)?.length, 1);
  assert.equal(storeCalls, 0);

  // Opening the channel (hover, then click: the window is still fresh)
  // refetches it, and the visit's own landing persists the head.
  const { renderHook, waitFor } = await import("@testing-library/react");
  const view = renderHook(() => useChannelMessagesQuery(channel), {
    wrapper: ({ children }) =>
      React.createElement(QueryClientProvider, { client }, children),
  });
  await waitFor(() => assert.equal(view.result.current.isSuccess, true));
  await waitFor(() => assert.equal(windowCalls, 2));
  await settle();
  assert.equal(storeCalls, 1);
  view.unmount();
  client.clear();
});

test("a channel opened while its prefetch is in flight is persisted as a visit", async () => {
  const client = await install();
  let release;
  windowGate = new Promise((resolve) => {
    release = resolve;
  });
  prefetchChannelMessages(client, channel);
  await settle();
  assert.equal(windowCalls, 1);
  // The click lands before the relay answers: the screen joins that fetch.
  const { renderHook, waitFor } = await import("@testing-library/react");
  const view = renderHook(() => useChannelMessagesQuery(channel), {
    wrapper: ({ children }) =>
      React.createElement(QueryClientProvider, { client }, children),
  });
  release();
  await waitFor(() => assert.equal(view.result.current.isSuccess, true));
  await settle();
  assert.equal(windowCalls, 1);
  assert.equal(storeCalls, 1);
  view.unmount();
  client.clear();
});

test("with the offline cache on, a hover prefetch saves no offline head; the visit does", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, {
    pubkey: "f".repeat(64),
    relayUrl: "wss://relay",
  });
  try {
    prefetchChannelMessages(client, channel);
    await settle();
    assert.equal(windowCalls, 1);
    // The persister flushes channel-window writes after 2 s.
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    assert.equal(offlineHeadWrites, 0);

    const { renderHook, waitFor } = await import("@testing-library/react");
    const view = renderHook(() => useChannelMessagesQuery(channel), {
      wrapper: ({ children }) =>
        React.createElement(QueryClientProvider, { client }, children),
    });
    await waitFor(() => assert.equal(view.result.current.isSuccess, true));
    await client.invalidateQueries({
      queryKey: channelMessagesKey(channel.id),
      exact: true,
      refetchType: "active",
    });
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    assert.ok(offlineHeadWrites >= 1, "the visit saves the head");
    view.unmount();
  } finally {
    stop();
    client.clear();
  }
});

test("a hover over a saved channel reads its offline head without recording a visit", async () => {
  const scope = { pubkey: "f".repeat(64), relayUrl: "wss://relay" };
  const client = await install({ offlineCache: true });
  // A head saved by an earlier visit, not yet in memory this session.
  await saveOffline(scope, "head", channel.id, [
    row("a", 30, "saved"),
    bounds(channel.id),
  ]);
  const [saved] = [...offlineRows.values()];
  assert.equal(saved?.kind, "head");
  offlineHeadPuts = [];
  const stop = persistOfflineQueries(client, scope);
  try {
    prefetchChannelMessages(client, channel);
    const key = channelMessagesKey(channel.id);
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => assert.equal(client.getQueryData(key)?.length, 1));
    assert.equal(client.getQueryData(key)[0].content, "saved");
    await new Promise((resolve) => setTimeout(resolve, 2_300));
    // No touch (lastVisitedAt) and no head write: boot order and eviction
    // still rank the channel by its last real visit.
    assert.deepEqual(offlineHeadPuts, []);
    assert.equal(
      offlineRows.get(`${saved.scope}|head|${channel.id}`).lastVisitedAt,
      saved.lastVisitedAt,
    );
  } finally {
    stop();
    client.clear();
  }
});

test("opening a saved channel records the visit on its offline head", async () => {
  const scope = { pubkey: "f".repeat(64), relayUrl: "wss://relay" };
  const client = await install({ offlineCache: true });
  await saveOffline(scope, "head", channel.id, [
    row("a", 30, "saved"),
    bounds(channel.id),
  ]);
  offlineHeadPuts = [];
  const { renderHook, waitFor } = await import("@testing-library/react");
  const view = renderHook(() => useChannelMessagesQuery(channel), {
    wrapper: ({ children }) =>
      React.createElement(QueryClientProvider, { client }, children),
  });
  await waitFor(() => assert.equal(view.result.current.isSuccess, true));
  assert.ok(
    offlineHeadPuts.some((record) => record.touch === true),
    "the visit touches the saved head",
  );
  view.unmount();
  client.clear();
});

const SCOPE = { pubkey: "f".repeat(64), relayUrl: "wss://relay" };
const flushed = () => new Promise((resolve) => setTimeout(resolve, 2_300));
async function openChannel(client) {
  const { renderHook, waitFor } = await import("@testing-library/react");
  const view = renderHook(() => useChannelMessagesQuery(channel), {
    wrapper: ({ children }) =>
      React.createElement(QueryClientProvider, { client }, children),
  });
  await waitFor(() => assert.equal(view.result.current.isSuccess, true));
  return view;
}
const headSaves = () => offlineHeadPuts.filter((record) => !record.touch);
const headTouches = () => offlineHeadPuts.filter((record) => record.touch);

test("with the offline cache on, a hover after a visit saves nothing, on either cache", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    const view = await openChannel(client);
    view.unmount();
    await flushed();
    offlineHeadPuts = [];
    // Later, stale: a hover refetches a channel already visited.
    await client.invalidateQueries({
      queryKey: channelMessagesKey(channel.id),
      refetchType: "none",
    });
    const nativeStores = storeCalls;
    prefetchChannelMessages(client, channel);
    await settle();
    assert.equal(windowCalls, 2);
    await flushed();
    assert.equal(headSaves().length, 0, "a hover never saves an offline head");
    assert.equal(storeCalls, nativeStores, "nor a native head");
  } finally {
    stop();
    client.clear();
  }
});

test("with the offline cache on, a visit whose refetch fails saves the hovered window", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    prefetchChannelMessages(client, channel);
    await settle();
    await flushed();
    assert.equal(headSaves().length, 0);
    windowFails = true;
    const view = await openChannel(client);
    // The visit's refetch (the latest write was a hover) fails.
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => assert.equal(windowCalls, 2));
    await flushed();
    assert.equal(headSaves().length, 1, "the visit saves what it shows");
    view.unmount();
  } finally {
    stop();
    client.clear();
  }
});

test("with the offline cache on, a visit that joins an in-flight prefetch is saved", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    let release;
    windowGate = new Promise((resolve) => {
      release = resolve;
    });
    prefetchChannelMessages(client, channel);
    await settle();
    const { renderHook, waitFor } = await import("@testing-library/react");
    const view = renderHook(() => useChannelMessagesQuery(channel), {
      wrapper: ({ children }) =>
        React.createElement(QueryClientProvider, { client }, children),
    });
    release();
    await waitFor(() => assert.equal(view.result.current.isSuccess, true));
    assert.equal(windowCalls, 1);
    await flushed();
    // The visit's own head store, then the persister's debounced save.
    assert.ok(headSaves().length >= 1);
    view.unmount();
  } finally {
    stop();
    client.clear();
  }
});

test("a hover inside a just-left visit's save debounce does not cancel that save", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    const view = await openChannel(client);
    await settle();
    // Left before the persister's 2 s flush; a stale hover refetch lands
    // inside that debounce.
    view.unmount();
    offlineHeadPuts = [];
    await client.invalidateQueries({
      queryKey: channelMessagesKey(channel.id),
      refetchType: "none",
    });
    prefetchChannelMessages(client, channel);
    await settle();
    assert.equal(windowCalls, 2);
    await flushed();
    assert.equal(headSaves().length, 1, "the visit's debounced save is kept");
    offlineHeadPuts = [];
    // That hover window is not saved later either.
    await client.invalidateQueries({
      queryKey: channelMessagesKey(channel.id),
      refetchType: "none",
    });
    prefetchChannelMessages(client, channel);
    await settle();
    await flushed();
    assert.equal(headSaves().length, 0);
  } finally {
    stop();
    client.clear();
  }
});

test("with the offline cache on, a visited channel hovered and then opened while its refetch fails is saved", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    const first = await openChannel(client);
    first.unmount();
    await flushed();
    // Later, stale: a hover lands newer rows; that alone saves nothing.
    await client.invalidateQueries({
      queryKey: channelMessagesKey(channel.id),
      refetchType: "none",
    });
    prefetchChannelMessages(client, channel);
    await settle();
    await flushed();
    offlineHeadPuts = [];
    // The visit's own refetch fails: only the persister can save what it shows.
    windowFails = true;
    const view = await openChannel(client);
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => assert.equal(windowCalls, 3));
    await flushed();
    assert.equal(headSaves().length, 1, "the visit saves the window it shows");
    view.unmount();
  } finally {
    stop();
    client.clear();
  }
});

test("offline cache: a hover over an evicted visited channel neither touches nor saves its head", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    const view = await openChannel(client);
    view.unmount();
    await flushed();
    assert.ok(headSaves().length >= 1, "the visit saved a head");
    // An hour later its messages were garbage-collected.
    client.removeQueries({
      queryKey: channelMessagesKey(channel.id),
      exact: true,
    });
    offlineHeadPuts = [];
    prefetchChannelMessages(client, channel);
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() =>
      assert.ok(client.getQueryData(channelMessagesKey(channel.id))),
    );
    await flushed();
    assert.equal(headTouches().length, 0, "no touch");
    assert.equal(headSaves().length, 0, "no save");
    // The visit that follows gives the row its touch.
    const again = await openChannel(client);
    await waitFor(() => assert.equal(headTouches().length, 1));
    again.unmount();
  } finally {
    stop();
    client.clear();
  }
});

test("native head cache: a hover over an evicted visited channel stores nothing", async () => {
  const client = await install();
  const view = await openChannel(client);
  view.unmount();
  await settle();
  const stored = storeCalls;
  assert.ok(stored >= 1);
  client.removeQueries({
    queryKey: channelMessagesKey(channel.id),
    exact: true,
  });
  prefetchChannelMessages(client, channel);
  const { waitFor } = await import("@testing-library/react");
  await waitFor(() =>
    assert.ok(client.getQueryData(channelMessagesKey(channel.id))),
  );
  await settle();
  assert.equal(storeCalls, stored);
  client.clear();
});

test("with the offline cache on, live rows' save is kept when the reader leaves within 2 s of them", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    prefetchChannelMessages(client, channel);
    await settle();
    // Hover, then open; the visit's refetch fails.
    windowFails = true;
    const view = await openChannel(client);
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => assert.equal(windowCalls, 2));
    await flushed();
    assert.equal(headSaves().length, 1, "the visit saved what it shows");
    offlineHeadPuts = [];
    // A live row lands on screen, and the reader leaves right away.
    client.setQueryData(["channel-window", channel.id], (store) => ({
      ...store,
    }));
    view.unmount();
    await flushed();
    assert.equal(headSaves().length, 1, "the live rows are saved");
  } finally {
    stop();
    client.clear();
  }
});

test("native head cache: hover only stores nothing; hover, then click stores the head", async () => {
  const client = await install();
  prefetchChannelMessages(client, channel);
  await settle();
  assert.equal(windowCalls, 1);
  assert.equal(storeCalls, 0, "a hover stores no head");
  const view = await openChannel(client);
  const { waitFor } = await import("@testing-library/react");
  await waitFor(() => assert.equal(storeCalls, 1, "the visit stores the head"));
  assert.equal(windowCalls, 2, "the visit refetched the hovered window");
  view.unmount();
  client.clear();
});

test("offline cache: hover only saves nothing; hover, then click saves the head", async () => {
  const client = await install({ offlineCache: true });
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    prefetchChannelMessages(client, channel);
    await settle();
    await flushed();
    assert.equal(windowCalls, 1);
    assert.equal(headSaves().length, 0, "a hover saves no head");
    const view = await openChannel(client);
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => assert.equal(windowCalls, 2));
    view.unmount();
    await flushed();
    assert.ok(headSaves().length >= 1, "the visit saves the head");
  } finally {
    stop();
    client.clear();
  }
});

test("the visit's refetch over a hovered window keeps its rows on screen", async () => {
  const client = await install();
  prefetchChannelMessages(client, channel);
  await settle();
  const hovered = client.getQueryData(channelMessagesKey(channel.id));
  assert.equal(hovered?.length, 1);
  let release;
  windowGate = new Promise((resolve) => {
    release = resolve;
  });
  const { renderHook, waitFor } = await import("@testing-library/react");
  const seen = [];
  const view = renderHook(
    () => {
      const result = useChannelMessagesQuery(channel);
      void result.isFetching;
      seen.push(result.data?.length ?? 0);
      return result;
    },
    {
      wrapper: ({ children }) =>
        React.createElement(QueryClientProvider, { client }, children),
    },
  );
  await waitFor(() => assert.equal(view.result.current.isFetching, true));
  assert.equal(windowCalls, 2);
  assert.equal(view.result.current.data, hovered, "no blank while it loads");
  release();
  await waitFor(() => assert.equal(view.result.current.isFetching, false));
  await settle();
  assert.equal(storeCalls, 1);
  assert.ok(
    seen.every((length) => length === 1),
    `every render shows the rows: ${seen}`,
  );
  view.unmount();
  client.clear();
});

test("hover, then open a saved channel while the relay reconnects: the visit is recorded", async () => {
  const client = await install({ offlineCache: true });
  await saveOffline(SCOPE, "head", channel.id, [
    row("a", 30, "saved"),
    bounds(channel.id),
  ]);
  const stop = persistOfflineQueries(client, SCOPE);
  try {
    prefetchChannelMessages(client, channel);
    const key = channelMessagesKey(channel.id);
    const { waitFor } = await import("@testing-library/react");
    await waitFor(() => assert.equal(client.getQueryData(key)?.length, 1));
    offlineHeadPuts = [];
    relayClient.connectionStateEmitter.set("reconnecting");
    const view = await openChannel(client);
    await waitFor(() =>
      assert.ok(
        offlineHeadPuts.some((record) => record.touch === true),
        "the visit touches the saved head",
      ),
    );
    view.unmount();
  } finally {
    relayClient.connectionStateEmitter.set("connected");
    stop();
    client.clear();
  }
});

test("opening a boot-seeded channel after a live merge still confirms it with the relay", async () => {
  const client = await install({ bootHead: true });
  const key = channelMessagesKey(channel.id);
  assert.equal(client.getQueryData(key)?.length, 1);
  // A live event lands before the channel is opened: the query is stamped
  // fresh, so mounting does not fetch.
  client.setQueryData(key, (rows) => [...rows, row("e", 45, "live")]);
  const view = await openChannel(client);
  assert.equal(windowCalls, 0);
  await refreshChannelWindowMessages(client, channel.id);
  assert.equal(windowCalls, 1, "the subscribe refresh asks the relay");
  assert.equal(isChannelRelayWindowConfirmed(client, channel.id), true);
  view.unmount();
  client.clear();
});

test("intent prefetch is skipped offline and capped at two in flight", async () => {
  const client = await install();
  onlineManager.setOnline(false);
  prefetchChannelMessages(client, channel);
  await settle();
  assert.equal(windowCalls, 0);
  onlineManager.setOnline(true);

  let release;
  windowGate = new Promise((resolve) => {
    release = resolve;
  });
  for (const id of ["one", "two", "three"]) {
    prefetchChannelMessages(client, channelNamed(id));
  }
  await settle();
  assert.equal(windowCalls, 2);
  release();
  await settle();
  // Slots free again once those land.
  prefetchChannelMessages(client, channelNamed("three"));
  await settle();
  assert.equal(windowCalls, 3);
  client.clear();
});

test("12.4: hover prefetch is off, so pointer-enter and focus on a sidebar row fetch nothing", async () => {
  assert.equal(CHANNEL_HOVER_PREFETCH_ENABLED, false);
  const client = await install();
  const { act, renderHook } = await import("@testing-library/react");
  const view = renderHook(() => useChannelPrefetchIntent(channel), {
    wrapper: ({ children }) =>
      React.createElement(QueryClientProvider, { client }, children),
  });
  await act(async () => {
    view.result.current.onPointerEnter();
    await new Promise((resolve) =>
      setTimeout(resolve, CHANNEL_PREFETCH_HOVER_MS + 100),
    );
    view.result.current.onPointerLeave();
    view.result.current.onFocus();
    await new Promise((resolve) =>
      setTimeout(resolve, CHANNEL_PREFETCH_HOVER_MS + 100),
    );
  });
  await settle();
  assert.equal(windowCalls, 0, "no get_channel_window");
  assert.equal(client.getQueryData(channelMessagesKey(channel.id)), undefined);
  view.unmount();
  client.clear();
});
