import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const { useJumpToEarlierMessage } = await import(
  "./useJumpToEarlierMessage.ts"
);
const { channelWindowKey } = await import(
  "@/features/messages/lib/messageQueryKeys"
);

globalThis.CSS ??= { escape: (value) => value };
const CHANNEL = "chan";
const STEP_MS = 400;
let root;
let host;
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const wait = (ms) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const until = async (done, ms = 4_000) => {
  for (let waited = 0; !done() && waited < ms; waited += 25) await wait(25);
};

/**
 * History as pages (newest first) in the query cache's window store;
 * `fetchOlder` appends the next page. Rendering the fetched rows can lag by
 * `mountDelayMs` (the timeline holding a prepend). The fake in-place jump
 * mirrors the real one: it succeeds for a rendered row (or a row the Timeline
 * already lists, which it reaches by index) and otherwise reports unavailable.
 */
async function mount({
  pages,
  log,
  mountDelayMs = 0,
  ownedFetch = false,
  stalledFetch = false,
  loadedIds = [],
  evictAtLoaded = 0,
  evictEvery = false,
}) {
  const client = new QueryClient();
  const container = document.createElement("div");
  let loaded = 1;
  let fetches = 0;
  const event = (id, index) => ({
    id,
    created_at: 10_000 - index,
    kind: 9,
    tags: [],
    content: id,
    pubkey: "p",
    sig: "",
  });
  const render = (ids) =>
    container.replaceChildren(
      ...ids.map((id) => {
        const row = document.createElement("article");
        row.dataset.messageId = id;
        return row;
      }),
    );
  const write = () => {
    client.setQueryData(channelWindowKey(CHANNEL), {
      pages: pages.slice(0, loaded).map((ids, page) => ({
        rows: ids.map((id, i) => ({ event: event(id, page * 100 + i) })),
        aux: [],
        hasMore: page === loaded - 1 ? loaded < pages.length : true,
        nextCursor: page === loaded - 1 && loaded < pages.length ? "c" : null,
      })),
      liveOverlay: [],
      liveAux: [],
      liveSummaries: {},
    });
    const ids = pages.slice(0, loaded).flat();
    setTimeout(() => render(ids), mountDelayMs);
    if (evictAtLoaded && loaded === evictAtLoaded) {
      // A newest-window refresh lands right after: only page zero remains.
      if (!evictEvery) evictAtLoaded = 0;
      setTimeout(() => {
        loaded = 1;
        write();
      }, 20);
    }
  };
  write();
  render(pages[0]);
  const fetchOlder = async () => {
    fetches += 1;
    if (stalledFetch) return; // swallowed failure: nothing changes
    if (ownedFetch) {
      setTimeout(() => {
        loaded = Math.min(loaded + 1, pages.length);
        write();
      }, 120);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
    loaded = Math.min(loaded + 1, pages.length);
    write();
  };
  const listed = new Map(loadedIds.map((id) => [id, {}]));
  const reachable = (id) =>
    listed.has(id) ||
    Boolean(container.querySelector(`[data-message-id="${id}"]`));
  const jump = (id, onUnavailable) => {
    if (reachable(id)) {
      log.push(["jumped", id]);
      return;
    }
    log.push(["attempt", id]);
    setTimeout(() => onUnavailable?.(), 30);
  };
  const timelineRef = { current: { getReadingContainer: () => container } };
  let api;
  function Harness({ channel }) {
    api = useJumpToEarlierMessage({
      channelId: channel,
      fetchOlder,
      jump,
      timelineRef,
      loadedMessages: listed,
      stepWaitMs: STEP_MS,
    });
    return null;
  }
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const renderHarness = (channel) =>
    act(async () =>
      root.render(
        React.createElement(
          QueryClientProvider,
          { client },
          React.createElement(Harness, { channel }),
        ),
      ),
    );
  await renderHarness(CHANNEL);
  return {
    jump: (...args) => api(...args),
    render: renderHarness,
    fetches: () => fetches,
  };
}

const outcome = (log) => log.filter(([kind]) => kind !== "attempt");

test("a rendered target jumps immediately without paging", async () => {
  const log = [];
  const h = await mount({ pages: [["a", "b"], ["c"]], log });
  h.jump("b", () => log.push(["unavailable"]));
  assert.deepEqual(log, [["jumped", "b"]]);
  assert.equal(h.fetches(), 0);
});

test("a row the Timeline already lists (off-screen) jumps without paging", async () => {
  const log = [];
  const h = await mount({
    pages: [["a"], ["b"]],
    log,
    loadedIds: ["reply-far-away"],
  });
  h.jump("reply-far-away", () => log.push(["unavailable"]));
  assert.deepEqual(log, [["jumped", "reply-far-away"]]);
  assert.equal(h.fetches(), 0);
});

test("pages until the target is in the store, then retries the jump while the prepend is held", async () => {
  const log = [];
  const h = await mount({
    pages: [["n1"], ["n2"], ["n3"], ["deep"], ["n5"]],
    log,
    mountDelayMs: 150,
  });
  h.jump("deep", () => log.push(["unavailable"]));
  await until(() => outcome(log).length > 0);
  assert.deepEqual(outcome(log), [["jumped", "deep"]]);
  assert.equal(h.fetches(), 3, "stops paging once the target is in the store");
});

test("waits for another older-history pass that owns the fetch", async () => {
  const log = [];
  const h = await mount({
    pages: [["n1"], ["n2"], ["deep"]],
    log,
    ownedFetch: true,
  });
  h.jump("deep", () => log.push(["unavailable"]));
  await until(() => outcome(log).length > 0);
  assert.deepEqual(outcome(log), [["jumped", "deep"]]);
  assert.equal(h.fetches(), 2);
});

test("falls back when history is exhausted", async () => {
  const log = [];
  const h = await mount({ pages: [["n1"], ["n2"]], log });
  h.jump("gone", () => log.push(["unavailable"]));
  await until(() => outcome(log).length > 0);
  assert.deepEqual(outcome(log), [["unavailable"]]);
  assert.equal(h.fetches(), 1);
});

test("falls back after repeated fetches make no progress (swallowed errors)", async () => {
  const log = [];
  const h = await mount({
    pages: [["n1"], ["n2"], ["deep"]],
    log,
    stalledFetch: true,
  });
  h.jump("deep", () => log.push(["unavailable"]));
  await until(() => outcome(log).length > 0, 3 * STEP_MS + 1_000);
  assert.deepEqual(outcome(log), [["unavailable"]]);
  assert.equal(h.fetches(), 2);
});

test("a row that never becomes reachable falls back at the settle deadline", async () => {
  const log = [];
  const h = await mount({
    pages: [["n1"], ["deep"]],
    log,
    mountDelayMs: 60_000,
  });
  h.jump("deep", () => log.push(["unavailable"]));
  await until(() => outcome(log).length > 0, STEP_MS + 1_500);
  assert.deepEqual(outcome(log), [["unavailable"]]);
  assert.ok(log.filter(([kind]) => kind === "attempt").length >= 2);
});

test("a newer jump or a channel change abandons an older search", async () => {
  const log = [];
  const h = await mount({
    pages: [["n1"], ["n2"], ["deep"]],
    log,
    mountDelayMs: 150,
  });
  h.jump("deep", () => log.push(["unavailable-deep"]));
  h.jump("n1", () => log.push(["unavailable-n1"]));
  await wait(1_000);
  assert.deepEqual(
    outcome(log),
    [["jumped", "n1"]],
    "only the newer jump lands",
  );

  await act(async () => root.unmount());
  host.remove();
  const later = [];
  const h2 = await mount({
    pages: [["m1"], ["m2"], ["target"]],
    log: later,
    mountDelayMs: 150,
  });
  h2.jump("target", () => later.push(["unavailable"]));
  await h2.render("other-channel");
  await wait(1_000);
  assert.deepEqual(
    outcome(later),
    [],
    "a channel change cancels without a fallback",
  );
});

test("a newest-window refresh that drops the loaded original restarts the search", async () => {
  const log = [];
  const h = await mount({
    pages: [["n1"], ["n2"], ["deep"]],
    log,
    mountDelayMs: 120,
    evictAtLoaded: 3,
  });
  h.jump("deep", () => log.push(["unavailable"]));
  await until(() => outcome(log).length > 0);
  assert.deepEqual(outcome(log), [["jumped", "deep"]]);
  assert.equal(h.fetches(), 4, "paged twice, evicted, paged twice again");
});

test("a refresh that keeps evicting the original falls back exactly once after the restart budget", async () => {
  const log = [];
  const h = await mount({
    pages: [["n1"], ["deep"]],
    log,
    mountDelayMs: 120,
    evictAtLoaded: 2,
    evictEvery: true,
  });
  h.jump("deep", () => log.push(["unavailable"]));
  await until(() => outcome(log).length > 0, 6_000);
  await wait(800);
  assert.deepEqual(outcome(log), [["unavailable"]], "one fallback, no jump");
  assert.equal(h.fetches(), 3, "the first search plus two restarts");
});
