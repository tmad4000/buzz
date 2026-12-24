import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";

import {
  SNAPSHOT_LIMIT,
  captureTimelinePaintSnapshot,
  mountTimelinePaintSnapshot,
  readTimelinePaintSnapshot,
} from "./timelinePaintSnapshot.ts";

// jsdom has no layout: give the elements the geometry a laid-out list has.
function sized(element, geometry) {
  for (const [key, value] of Object.entries(geometry)) {
    Object.defineProperty(element, key, { configurable: true, value });
  }
  return element;
}

/** host > scroller > content > rows, the shape virtua renders. */
function paintedList({ atBottom = true, rows = 4, width = 800 } = {}) {
  const host = sized(document.createElement("div"), { clientWidth: width });
  host.className = "relative h-full";
  const scroller = sized(document.createElement("div"), {
    clientHeight: 300,
    scrollHeight: 1_000,
  });
  scroller.dataset.buzzConversationScroll = "true";
  scroller.dataset.testid = "message-timeline";
  scroller.scrollTop = atBottom ? 700 : 100;
  const content = document.createElement("div");
  for (let index = 0; index < rows; index += 1) {
    const row = sized(document.createElement("div"), {
      offsetTop: index * 250,
      offsetHeight: 250,
    });
    row.dataset.messageId = `m${index}`;
    row.textContent = `message ${index}`;
    content.append(row);
  }
  scroller.append(content);
  host.append(scroller);
  const wrapper = document.createElement("div");
  wrapper.dataset.renderPending = "false";
  wrapper.append(host);
  const container = document.createElement("div");
  container.className = "absolute inset-0";
  container.style.opacity = "0";
  container.append(wrapper);
  const timeline = document.createElement("main");
  timeline.className = "dark-surface";
  timeline.append(container);
  document.body.append(timeline);
  return { container, host, timeline };
}

test("a reader leaving at the live bottom leaves a copy, trimmed to the viewport", () => {
  const client = new QueryClient();
  const { container, host, timeline } = paintedList();
  captureTimelinePaintSnapshot(client, "a", host, container);
  const snapshot = readTimelinePaintSnapshot(client, "a");
  assert.ok(snapshot);
  assert.equal(snapshot.width, 800);
  // Viewport 700..1000 +/- 150: rows 2 (500..750) and 3 (750..1000) stay,
  // row 1 (250..500) ends before 550 and row 0 is far above.
  const kept = Array.from(
    snapshot.host.querySelectorAll("[data-message-id]"),
    (row) => row.dataset.messageId,
  );
  assert.deepEqual(kept, ["m2", "m3"]);
  // Only the wrappers inside the container; its cover style is not copied.
  assert.deepEqual(snapshot.innerAncestors, [
    { tagName: "div", attributes: [["class", "absolute inset-0"]] },
    { tagName: "div", attributes: [["data-render-pending", "false"]] },
  ]);
  // Scoped to its query client (identity / community).
  assert.equal(readTimelinePaintSnapshot(new QueryClient(), "a"), null);
  timeline.remove();
});

test("no copy for a reader who left mid-history; it would land elsewhere", () => {
  const client = new QueryClient();
  const { container, host, timeline } = paintedList({ atBottom: true });
  captureTimelinePaintSnapshot(client, "a", host, container);
  timeline.remove();
  const scrolledUp = paintedList({ atBottom: false });
  captureTimelinePaintSnapshot(
    client,
    "a",
    scrolledUp.host,
    scrolledUp.container,
  );
  // The older copy is dropped too, never shown for the newer state.
  assert.equal(readTimelinePaintSnapshot(client, "a"), null);
  scrolledUp.timeline.remove();
});

test("copies are bounded per client and die with the evicted channel cache", () => {
  const client = new QueryClient();
  const { container, host, timeline } = paintedList();
  client.setQueryData(["channel-messages", "c1"], [{ id: "x" }]);
  for (let index = 0; index <= SNAPSHOT_LIMIT; index += 1) {
    captureTimelinePaintSnapshot(client, `c${index}`, host, container);
  }
  assert.equal(readTimelinePaintSnapshot(client, "c0"), null);
  assert.ok(readTimelinePaintSnapshot(client, `c${SNAPSHOT_LIMIT}`));
  assert.ok(readTimelinePaintSnapshot(client, "c1"));
  client.removeQueries({ queryKey: ["channel-messages", "c1"], exact: true });
  assert.equal(readTimelinePaintSnapshot(client, "c1"), null);
  timeline.remove();
});

test("the shown copy is invisible to document queries and refuses another width", () => {
  const client = new QueryClient();
  const { container, host, timeline } = paintedList();
  captureTimelinePaintSnapshot(client, "a", host, container);
  timeline.remove();
  const snapshot = readTimelinePaintSnapshot(client, "a");

  const narrow = sized(document.createElement("div"), { clientWidth: 600 });
  document.body.append(narrow);
  assert.equal(mountTimelinePaintSnapshot(narrow, snapshot), false);
  narrow.remove();

  const overlay = sized(document.createElement("div"), { clientWidth: 800 });
  document.body.append(overlay);
  assert.equal(mountTimelinePaintSnapshot(overlay, snapshot), true);
  // Closed shadow root: app code and test locators see no duplicate rows.
  assert.equal(overlay.shadowRoot, null);
  assert.equal(document.querySelector("[data-message-id]"), null);
  assert.equal(
    document.querySelector('[data-testid="message-timeline"]'),
    null,
  );
  // Shown twice, mounted twice: each show is its own clone.
  const again = sized(document.createElement("div"), { clientWidth: 800 });
  document.body.append(again);
  assert.equal(mountTimelinePaintSnapshot(again, snapshot), true);
  assert.ok(snapshot.host.querySelector("[data-message-id]"));
  overlay.remove();
  again.remove();
});

test("no copy while the list shows the unread divider; re-entry will not", () => {
  const client = new QueryClient();
  const { container, host, timeline } = paintedList();
  captureTimelinePaintSnapshot(client, "a", host, container);
  assert.ok(readTimelinePaintSnapshot(client, "a"));
  const divider = document.createElement("div");
  divider.dataset.testid = "message-unread-divider";
  host.firstElementChild.firstElementChild.prepend(divider);
  captureTimelinePaintSnapshot(client, "a", host, container);
  assert.equal(readTimelinePaintSnapshot(client, "a"), null);
  timeline.remove();
});

test("a copy is dropped when the cached messages changed while the reader was away", () => {
  const client = new QueryClient();
  const key = ["channel-messages", "a"];
  const event = (id, content) => ({
    id,
    pubkey: "p",
    created_at: 1,
    kind: 40002,
    tags: [["h", "a"]],
    content,
    sig: "",
  });
  client.setQueryData(key, [event("m2", "hello"), event("m3", "world")]);
  const { container, host, timeline } = paintedList();
  captureTimelinePaintSnapshot(client, "a", host, container);
  // The same events rebuilt into a new array (a no-op refresh) keep the copy.
  client.setQueryData(key, [event("m2", "hello"), event("m3", "world")]);
  assert.ok(readTimelinePaintSnapshot(client, "a"));
  // An edit merged into the cache while away: the copy would show old text.
  client.setQueryData(key, [event("m2", "hello"), event("m3", "edited")]);
  assert.equal(readTimelinePaintSnapshot(client, "a"), null);

  // A deletion (the row leaves the cache) drops it too.
  client.setQueryData(key, [event("m2", "hello"), event("m3", "world")]);
  captureTimelinePaintSnapshot(client, "a", host, container);
  assert.ok(readTimelinePaintSnapshot(client, "a"));
  client.setQueryData(key, [event("m2", "hello")]);
  assert.equal(readTimelinePaintSnapshot(client, "a"), null);
  timeline.remove();
});
