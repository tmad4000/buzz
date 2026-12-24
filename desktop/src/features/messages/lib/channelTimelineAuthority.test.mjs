import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";

import {
  CHANNEL_MESSAGES_STALE_MS,
  hasAuthoritativeChannelTimeline,
  hasPaintableChannelTimeline,
  isChannelRelayWindowConfirmed,
  markChannelTimelineAuthoritative,
} from "./channelTimelineAuthority.ts";
import { channelMessagesKey } from "./messageQueryKeys.ts";
import { resolveTimelineQueryLoadingState } from "./timelineLoadingState.ts";

const row = { id: "e1", kind: 9, content: "hi", tags: [], created_at: 1 };

test("live-seeded rows are not paintable; a fetched window is", () => {
  const client = new QueryClient();
  client.setQueryData(channelMessagesKey("a"), [row]);
  assert.equal(hasPaintableChannelTimeline(client, "a"), false);
  markChannelTimelineAuthoritative(client, "a");
  assert.equal(hasPaintableChannelTimeline(client, "a"), true);
  // Scoped per client: another community's client never inherits the proof.
  const other = new QueryClient();
  other.setQueryData(channelMessagesKey("a"), [row]);
  assert.equal(hasPaintableChannelTimeline(other, "a"), false);
});

test("the proof needs rows and dies with the evicted cache entry", () => {
  const client = new QueryClient();
  markChannelTimelineAuthoritative(client, "a");
  assert.equal(hasAuthoritativeChannelTimeline(client, "a"), false);
  client.setQueryData(channelMessagesKey("a"), [row]);
  assert.equal(hasAuthoritativeChannelTimeline(client, "a"), true);
  client.removeQueries({ queryKey: channelMessagesKey("a"), exact: true });
  // Live feed re-seeds after eviction: cold again, skeleton guard applies.
  client.setQueryData(channelMessagesKey("a"), [row]);
  assert.equal(hasAuthoritativeChannelTimeline(client, "a"), false);
});

test("re-entering a stale fetched channel paints at once instead of holding the skeleton", () => {
  const status = {
    isEnabled: true,
    isPending: false,
    isFetching: true, // stale revalidation in flight
    isPlaceholderData: false,
    dataLength: 40,
    isError: false,
  };
  // Previous channel settled; re-entry of "a" with cached rows.
  const before = resolveTimelineQueryLoadingState("b", "a", status, false);
  assert.deepEqual(before, { settledChannelId: "b", isLoading: true });
  const after = resolveTimelineQueryLoadingState("b", "a", status, true);
  assert.deepEqual(after, { settledChannelId: "a", isLoading: false });
});

test("a relay window is confirmed while young and until the channel is invalidated", async () => {
  const client = new QueryClient();
  const key = channelMessagesKey("a");
  client.setQueryData(key, [row]);
  assert.equal(isChannelRelayWindowConfirmed(client, "a"), false);
  markChannelTimelineAuthoritative(client, "a");
  const now = Date.now();
  assert.equal(isChannelRelayWindowConfirmed(client, "a", now), true);
  // Aged by the window's own fetch time, not by later cache writes.
  client.setQueryData(key, [row, { ...row, id: "e2" }]);
  assert.equal(
    isChannelRelayWindowConfirmed(client, "a", now + CHANNEL_MESSAGES_STALE_MS),
    false,
  );
  // An invalidation (reconnect) unconfirms it even after a live merge.
  await client.invalidateQueries({ queryKey: key, refetchType: "none" });
  client.setQueryData(key, [row]);
  assert.equal(isChannelRelayWindowConfirmed(client, "a", now), false);
  markChannelTimelineAuthoritative(client, "a");
  assert.equal(isChannelRelayWindowConfirmed(client, "a"), true);
  client.removeQueries({ queryKey: key, exact: true });
  assert.equal(isChannelRelayWindowConfirmed(client, "a"), false);
});
