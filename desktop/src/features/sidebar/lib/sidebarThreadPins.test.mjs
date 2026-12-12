import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addSidebarThreadPin,
  MAX_SIDEBAR_THREAD_PINS,
  markSidebarThreadSeen,
  moveSidebarThreadPin,
  observeSidebarThreadCount,
  parseSidebarThreadPins,
  removeSidebarThreadPin,
  renameSidebarThreadPin,
  restoreSidebarThreadPin,
  sidebarThreadPinsKey,
  threadPinDisplayTitle,
  threadPinTitleFromBody,
  threadPinUnreadCount,
} from "./sidebarThreadPins.ts";

const ROOT = "a".repeat(64);
const pinOf = (id, extra = {}) => ({
  id,
  channelId: "chan-1",
  title: `t-${id}`,
  seen: null,
  known: null,
  ...extra,
});

test("pins are personal per community and identity", () => {
  const keys = [
    ["wss://a", "alice"],
    ["wss://a", "bob"],
    ["wss://b", "alice"],
    ["wss://a:alice", ""],
  ].map(([community, identity]) => sidebarThreadPinsKey(community, identity));
  assert.equal(new Set(keys).size, keys.length);
});

test("title is the root's first non-empty line without block markers", () => {
  assert.equal(
    threadPinTitleFromBody("\n\n# Launch plan\nbody"),
    "Launch plan",
  );
  assert.equal(threadPinTitleFromBody("> - quoted   item"), "quoted item");
  assert.equal(threadPinTitleFromBody("  \n "), "Thread");
  const long = threadPinTitleFromBody("x".repeat(500));
  assert.equal(long.length, 240);
  assert.ok(long.endsWith("…"));
});

test("storage parsing is bounded and drops malformed or optimistic entries", () => {
  assert.deepEqual(parseSidebarThreadPins("not json"), []);
  assert.deepEqual(parseSidebarThreadPins('{"id":"x"}'), []);
  assert.deepEqual(parseSidebarThreadPins(null), []);
  const parsed = parseSidebarThreadPins(
    JSON.stringify([
      null,
      { id: 5, channelId: "c", title: "bad id" },
      { id: "optimistic-1", channelId: "c", title: "pending" },
      { id: "no-channel", title: "x" },
      { id: "x", channelId: "c", title: "first", seen: 2, known: 5 },
      { id: "x", channelId: "c", title: "duplicate" },
      {
        id: "y",
        channelId: "c",
        title: "",
        customTitle: "  ",
        seen: -1,
        known: 1.5,
      },
    ]),
  );
  assert.deepEqual(parsed, [
    { id: "x", channelId: "c", title: "first", seen: 2, known: 5 },
    { id: "y", channelId: "c", title: "Thread", seen: null, known: null },
  ]);
  const many = Array.from({ length: 80 }, (_, index) => pinOf(`id-${index}`));
  assert.equal(
    parseSidebarThreadPins(JSON.stringify(many)).length,
    MAX_SIDEBAR_THREAD_PINS,
  );
});

test("add starts with nothing unread, rejects duplicates, optimistic ids and overflow", () => {
  const one = addSidebarThreadPin([], {
    id: ROOT,
    channelId: "chan-1",
    title: "Root",
    known: 4,
  });
  assert.deepEqual(one, [
    { id: ROOT, channelId: "chan-1", title: "Root", seen: 4, known: 4 },
  ]);
  assert.equal(threadPinUnreadCount(one[0]), 0);
  assert.equal(
    addSidebarThreadPin(one, { id: ROOT, channelId: "chan-1", title: "again" }),
    one,
  );
  assert.equal(
    addSidebarThreadPin(one, {
      id: "optimistic-2",
      channelId: "chan-1",
      title: "x",
    }),
    one,
  );
  const full = Array.from({ length: MAX_SIDEBAR_THREAD_PINS }, (_, index) =>
    pinOf(`id-${index}`),
  );
  assert.equal(
    addSidebarThreadPin(full, { id: "new", channelId: "c", title: "x" }),
    full,
  );
});

test("unpin only removes the reference; move and rename are personal", () => {
  const pins = [pinOf("a"), pinOf("b"), pinOf("c")];
  assert.deepEqual(
    removeSidebarThreadPin(pins, "b").map((pin) => pin.id),
    ["a", "c"],
  );
  assert.equal(removeSidebarThreadPin(pins, "zzz"), pins);
  assert.deepEqual(
    moveSidebarThreadPin(pins, "a", 2).map((pin) => pin.id),
    ["b", "c", "a"],
  );
  assert.deepEqual(
    moveSidebarThreadPin(pins, "c", -5).map((pin) => pin.id),
    ["c", "a", "b"],
  );
  assert.equal(moveSidebarThreadPin(pins, "a", 0), pins);

  const renamed = renameSidebarThreadPin(pins, "a", "  My   tab ");
  assert.equal(threadPinDisplayTitle(renamed[0]), "My tab");
  assert.equal(renamed[0].title, "t-a");
  // A blank rename, or the default title itself, restores the default.
  for (const value of ["   ", "t-a"]) {
    const restored = renameSidebarThreadPin(renamed, "a", value);
    assert.equal(restored[0].customTitle, undefined);
    assert.equal(threadPinDisplayTitle(restored[0]), "t-a");
  }
});

test("unread counts new replies since last open and only opening advances the baseline", () => {
  let pins = [pinOf(ROOT)];
  // First observation is the baseline: nothing from before is unread.
  pins = observeSidebarThreadCount(pins, ROOT, 3, false);
  assert.deepEqual([pins[0].seen, pins[0].known], [3, 3]);
  pins = observeSidebarThreadCount(pins, ROOT, 5, false);
  assert.equal(threadPinUnreadCount(pins[0]), 2);
  // Observing again while closed never advances what was seen.
  pins = observeSidebarThreadCount(pins, ROOT, 6, false);
  assert.equal(threadPinUnreadCount(pins[0]), 3);
  // Deletes count down: the baseline never stays above the total.
  pins = observeSidebarThreadCount(pins, ROOT, 2, false);
  assert.deepEqual([pins[0].seen, pins[0].known], [2, 2]);
  pins = observeSidebarThreadCount(pins, ROOT, 4, false);
  assert.equal(threadPinUnreadCount(pins[0]), 2);
  // Viewing the thread catches up.
  const seen = markSidebarThreadSeen(pins, ROOT);
  assert.equal(threadPinUnreadCount(seen[0]), 0);
  const openObserved = observeSidebarThreadCount(pins, ROOT, 7, true);
  assert.equal(threadPinUnreadCount(openObserved[0]), 0);
  // Unchanged observations keep identity (no write).
  assert.equal(observeSidebarThreadCount(seen, ROOT, 4, false), seen);
  assert.equal(observeSidebarThreadCount(seen, "missing", 4, false), seen);
  assert.equal(observeSidebarThreadCount(seen, ROOT, -1, false), seen);
});

test("undo restores the same pin at its old position, once, within the cap", () => {
  const removed = { ...pinOf("b"), customTitle: "Mine", seen: 2, known: 5 };
  const pins = [pinOf("a"), pinOf("c")];
  const restored = restoreSidebarThreadPin(pins, removed, 1);
  assert.deepEqual(
    restored.map((pin) => pin.id),
    ["a", "b", "c"],
  );
  assert.equal(restored[1], removed);
  assert.equal(restoreSidebarThreadPin(restored, removed, 0), restored);
  assert.deepEqual(
    restoreSidebarThreadPin(pins, removed, 99).map((pin) => pin.id),
    ["a", "c", "b"],
  );
  const full = Array.from({ length: MAX_SIDEBAR_THREAD_PINS }, (_, index) =>
    pinOf(`id-${index}`),
  );
  assert.equal(restoreSidebarThreadPin(full, removed, 0), full);
});

test("a cached-window count never lowers the count; only a live summary can", () => {
  let pins = [pinOf(ROOT, { seen: 0, known: 0 })];
  pins = observeSidebarThreadCount(pins, ROOT, 3, false, true);
  assert.equal(threadPinUnreadCount(pins[0]), 3);
  // Opening with a stale window count (0): seen catches up to what is known.
  pins = observeSidebarThreadCount(pins, ROOT, 0, true, false);
  assert.deepEqual([pins[0].seen, pins[0].known], [3, 3]);
  // One more live reply after the open shows exactly one new reply.
  pins = observeSidebarThreadCount(pins, ROOT, 4, false, true);
  assert.equal(threadPinUnreadCount(pins[0]), 1);
  // A higher window count still raises it; a live delete still lowers it.
  pins = observeSidebarThreadCount(pins, ROOT, 6, false, false);
  assert.equal(pins[0].known, 6);
  pins = observeSidebarThreadCount(pins, ROOT, 2, false, true);
  assert.deepEqual([pins[0].seen, pins[0].known], [2, 2]);
});
