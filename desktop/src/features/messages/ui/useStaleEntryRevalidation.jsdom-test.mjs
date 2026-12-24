import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

import { markChannelTimelineAuthoritative } from "../lib/channelTimelineAuthority.ts";
import {
  useStaleEntryRevalidation,
  withSeenHeld,
} from "./useStaleEntryRevalidation.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const key = ["channel-messages", "a"];
const STALE = Date.now() - 10 * 60_000;

function mount(client, options) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const seen = [];
  function Probe() {
    seen.push(useStaleEntryRevalidation(client, "a", options));
    return null;
  }
  act(() => root.render(React.createElement(Probe)));
  return {
    latest: () => seen.at(-1),
    unmount: () => act(() => root.unmount()),
  };
}

test("a window older than five minutes waits for a relay window; other cache writes do not release it", () => {
  const client = new QueryClient();
  client.setQueryData(key, [{ id: "old" }]);
  markChannelTimelineAuthoritative(client, "a");
  const realNow = Date.now;
  const later = realNow() + 6 * 60_000;
  Date.now = () => later;
  try {
    const view = mount(client);
    assert.equal(view.latest(), true);
    // A live merge (or any setQueryData) makes the query fresh, not confirmed.
    act(() => client.setQueryData(key, [{ id: "old" }, { id: "live" }]));
    assert.equal(view.latest(), true);
    // The relay window reconciles.
    act(() => markChannelTimelineAuthoritative(client, "a"));
    assert.equal(view.latest(), false);
    view.unmount();
  } finally {
    Date.now = realNow;
  }
});

test("a reconnect gap is not hidden by a live merge before the channel is opened", async () => {
  const client = new QueryClient();
  client.setQueryData(key, [{ id: "old" }]);
  markChannelTimelineAuthoritative(client, "a");
  // Reconnect: the channel's window may now be behind.
  await client.invalidateQueries({ queryKey: key, refetchType: "none" });
  // One live message merges in, clearing the query's own invalidated flag.
  client.setQueryData(key, [{ id: "old" }, { id: "live" }]);
  assert.equal(client.getQueryState(key)?.isInvalidated, false);
  const view = mount(client);
  assert.equal(view.latest(), true);
  act(() => markChannelTimelineAuthoritative(client, "a"));
  assert.equal(view.latest(), false);
  view.unmount();
});

test("a boot-seeded head waits even when fresh; consuming the seed does not release it", () => {
  const client = new QueryClient();
  // Seeded heads carry no relay confirmation in this client.
  client.setQueryData(["channel-messages", "a"], [{ id: "seeded" }]);
  const view = mount(client);
  assert.equal(view.latest(), true);
  act(() => client.setQueryData(key, [{ id: "seeded" }]));
  assert.equal(view.latest(), true);
  act(() => markChannelTimelineAuthoritative(client, "a"));
  assert.equal(view.latest(), false);
  view.unmount();
});

test("a failed revalidation releases the hold", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(key, [{ id: "old" }], { updatedAt: STALE });
  const view = mount(client);
  assert.equal(view.latest(), true);
  await act(() =>
    client
      .fetchQuery({
        queryKey: key,
        queryFn: () => Promise.reject(new Error("relay down")),
      })
      .catch(() => {}),
  );
  assert.equal(view.latest(), false);
  view.unmount();
});

test("the until-confirmed hold outlasts a failed or paused fetch and ends on a relay window", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(key, [{ id: "old" }], { updatedAt: STALE });
  const view = mount(client, { untilConfirmed: true });
  const landing = mount(client);
  assert.equal(view.latest(), true);
  await act(() =>
    client
      .fetchQuery({
        queryKey: key,
        queryFn: () => Promise.reject(new Error("relay down")),
      })
      .catch(() => {}),
  );
  assert.equal(landing.latest(), false, "the landing settles");
  assert.equal(view.latest(), true, "after-seen still waits");
  act(() => markChannelTimelineAuthoritative(client, "a"));
  assert.equal(view.latest(), false);
  view.unmount();
  landing.unmount();
});

test("a fresh relay-fetched entry, a cold channel and no client never wait", () => {
  const fresh = new QueryClient();
  fresh.setQueryData(key, [{ id: "m" }]);
  markChannelTimelineAuthoritative(fresh, "a");
  const freshView = mount(fresh);
  assert.equal(freshView.latest(), false);
  freshView.unmount();
  const coldView = mount(new QueryClient());
  assert.equal(coldView.latest(), false);
  coldView.unmount();
  const noClient = mount(null);
  assert.equal(noClient.latest(), false);
  noClient.unmount();
});

test("after-seen reading is withheld from rows until the window is confirmed", () => {
  const client = new QueryClient();
  client.setQueryData(key, [{ id: "seeded" }]);
  const onSeen = () => {};
  const view = { mode: "threads", channelRead: { onSeen, markRead: () => {} } };
  const container = document.createElement("div");
  const root = createRoot(container);
  const rowSaw = [];
  function Row({ held }) {
    rowSaw.push(withSeenHeld(view, held).channelRead.onSeen);
    return null;
  }
  function Timeline() {
    return React.createElement(Row, {
      held: useStaleEntryRevalidation(client, "a"),
    });
  }
  act(() => root.render(React.createElement(Timeline)));
  assert.equal(rowSaw.at(-1), undefined);
  // Other channelRead actions stay available while held.
  assert.equal(
    typeof withSeenHeld(view, true).channelRead.markRead,
    "function",
  );
  act(() => markChannelTimelineAuthoritative(client, "a"));
  assert.equal(rowSaw.at(-1), onSeen);
  assert.equal(withSeenHeld(view, false), view);
  act(() => root.unmount());
});
