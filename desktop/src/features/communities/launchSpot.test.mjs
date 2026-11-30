import assert from "node:assert/strict";
import test from "node:test";

import {
  clearCommunityDestinations,
  loadCommunityDestination,
  loadCommunityReadingAnchor,
  loadCommunitySpot,
  removeCommunityDestination,
  saveCommunityDestination,
  saveCommunityReadingAnchor,
  saveCommunitySpot,
} from "./communityNavigationStorage.ts";
import {
  armSpotAnchor,
  beginSpotScope,
  consumeSpotAnchor,
  decideSpotRestore,
  freezeActiveSpot,
  isSpotFrozen,
  isSpotScopeSettled,
  readingAnchorCandidates,
  resetLaunchSpotStateForTests,
  setActiveSpotScope,
  spotForRoute,
} from "./launchSpot.ts";

function createMemoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => Array.from(values.keys())[index] ?? null,
    get length() {
      return values.size;
    },
  };
}

const ALICE = "a".repeat(64);
const BOB = "b".repeat(64);
const home = { view: "home", channelId: null, threadId: null, messageId: null };
const available = () => true;

test("spot round-trips channel and open thread per account", () => {
  const storage = createMemoryStorage();
  saveCommunitySpot(
    "alpha",
    ALICE,
    { kind: "channel", channelId: "general", threadId: "root-1" },
    storage,
  );
  saveCommunitySpot(
    "alpha",
    BOB,
    { kind: "channel", channelId: "dm-bob" },
    storage,
  );

  assert.deepEqual(loadCommunitySpot("alpha", ALICE, storage), {
    kind: "channel",
    channelId: "general",
    threadId: "root-1",
    pubkey: ALICE,
  });
  assert.equal(loadCommunitySpot("alpha", BOB, storage)?.channelId, "dm-bob");
  // The legacy community entry keeps feeding the community-switch path.
  assert.equal(loadCommunityDestination("alpha", storage)?.channelId, "dm-bob");
});

test("another account never inherits a pubkey-tagged legacy spot", () => {
  const storage = createMemoryStorage({
    "buzz-community-destinations": JSON.stringify({
      alpha: { kind: "channel", channelId: "secret", pubkey: ALICE },
    }),
  });
  assert.equal(loadCommunitySpot("alpha", BOB, storage), null);
  assert.equal(loadCommunitySpot("alpha", ALICE, storage)?.channelId, "secret");
});

test("an untagged pre-11.4 destination is adopted by the account", () => {
  const storage = createMemoryStorage();
  saveCommunityDestination(
    "alpha",
    { kind: "channel", channelId: "general" },
    storage,
  );
  assert.equal(
    loadCommunitySpot("alpha", ALICE, storage)?.channelId,
    "general",
  );
});

test("community isolation: another community has its own spot", () => {
  const storage = createMemoryStorage();
  saveCommunitySpot(
    "alpha",
    ALICE,
    { kind: "channel", channelId: "a" },
    storage,
  );
  saveCommunitySpot(
    "bravo",
    ALICE,
    { kind: "channel", channelId: "b" },
    storage,
  );
  assert.equal(loadCommunitySpot("alpha", ALICE, storage)?.channelId, "a");
  assert.equal(loadCommunitySpot("bravo", ALICE, storage)?.channelId, "b");
});

test("corrupt or missing stores read as empty and recover on save", () => {
  const storage = createMemoryStorage({
    "buzz-community-destinations": "{not json",
    "buzz-community-reading-anchors": "[]",
  });
  assert.equal(loadCommunitySpot("alpha", ALICE, storage), null);
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "c", storage), null);
  assert.equal(loadCommunitySpot("alpha", ALICE, createMemoryStorage()), null);

  const malformed = createMemoryStorage({
    "buzz-community-destinations": JSON.stringify({
      [`alpha|${ALICE}`]: { kind: "channel", channelId: "c", threadId: "" },
    }),
    "buzz-community-reading-anchors": JSON.stringify({
      [`alpha|${ALICE}`]: { c: { id: "m", offset: "x", neighbors: [] } },
    }),
  });
  assert.equal(loadCommunitySpot("alpha", ALICE, malformed), null);
  assert.equal(
    loadCommunityReadingAnchor("alpha", ALICE, "c", malformed),
    null,
  );

  saveCommunitySpot("alpha", ALICE, { kind: "home" }, storage);
  assert.equal(loadCommunitySpot("alpha", ALICE, storage)?.kind, "home");
});

test("reading anchors are scoped, bounded and cleared with the community", () => {
  const storage = createMemoryStorage();
  const anchor = (id) => ({
    id,
    offset: -12.5,
    createdAt: 100,
    neighbors: Array.from({ length: 40 }, (_, n) => `n${n}`),
  });
  for (let n = 0; n < 10; n += 1) {
    saveCommunityReadingAnchor(
      "alpha",
      ALICE,
      `c${n}`,
      anchor(`m${n}`),
      storage,
    );
  }
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "c0", storage), null);
  const kept = loadCommunityReadingAnchor("alpha", ALICE, "c9", storage);
  assert.equal(kept?.id, "m9");
  assert.equal(kept?.offset, -12.5);
  assert.equal(kept?.neighbors.length, 12);
  assert.equal(loadCommunityReadingAnchor("alpha", BOB, "c9", storage), null);

  saveCommunityReadingAnchor("alpha", ALICE, "c9", null, storage);
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "c9", storage), null);

  saveCommunitySpot(
    "alpha",
    ALICE,
    { kind: "channel", channelId: "c8" },
    storage,
  );
  removeCommunityDestination("alpha", storage);
  assert.equal(loadCommunitySpot("alpha", ALICE, storage), null);
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "c8", storage), null);

  saveCommunityReadingAnchor("bravo", ALICE, "c", anchor("m"), storage);
  clearCommunityDestinations(storage);
  assert.equal(loadCommunityReadingAnchor("bravo", ALICE, "c", storage), null);
});

test("Home at launch restores the saved channel and thread", () => {
  assert.deepEqual(
    decideSpotRestore({
      explicitNavigation: false,
      isChannelAvailable: available,
      route: home,
      spot: { kind: "channel", channelId: "general", threadId: "root" },
    }),
    {
      kind: "navigate",
      channelId: "general",
      threadId: "root",
      anchorChannelId: "general",
    },
  );
});

test("a deep link or notification tap before restore wins", () => {
  const spot = { kind: "channel", channelId: "general", threadId: "root" };
  assert.deepEqual(
    decideSpotRestore({
      explicitNavigation: true,
      isChannelAvailable: available,
      route: {
        view: "channel",
        channelId: "other",
        threadId: null,
        messageId: null,
      },
      spot,
    }),
    { kind: "none", anchorChannelId: null },
  );
  // A message target is explicit even without a boot navigation event.
  assert.deepEqual(
    decideSpotRestore({
      explicitNavigation: false,
      isChannelAvailable: available,
      route: {
        view: "channel",
        channelId: "general",
        threadId: null,
        messageId: "target",
      },
      spot,
    }),
    { kind: "none", anchorChannelId: null },
  );
});

test("a channel that is no longer available is forgotten, not opened", () => {
  assert.deepEqual(
    decideSpotRestore({
      explicitNavigation: false,
      isChannelAvailable: () => false,
      route: home,
      spot: { kind: "channel", channelId: "gone" },
    }),
    { kind: "forget" },
  );
});

test("reload on the saved channel keeps its route and re-adds the thread", () => {
  const route = {
    view: "channel",
    channelId: "general",
    threadId: null,
    messageId: null,
  };
  assert.deepEqual(
    decideSpotRestore({
      explicitNavigation: false,
      isChannelAvailable: available,
      route,
      spot: { kind: "channel", channelId: "general", threadId: "root" },
    }),
    {
      kind: "navigate",
      channelId: "general",
      threadId: "root",
      anchorChannelId: "general",
    },
  );
  assert.deepEqual(
    decideSpotRestore({
      explicitNavigation: false,
      isChannelAvailable: available,
      route: { ...route, threadId: "explicit" },
      spot: { kind: "channel", channelId: "general", threadId: "root" },
    }),
    { kind: "none", anchorChannelId: "general" },
  );
  assert.deepEqual(
    decideSpotRestore({
      explicitNavigation: false,
      isChannelAvailable: available,
      route: home,
      spot: { kind: "home" },
    }),
    { kind: "none", anchorChannelId: null },
  );
});

test("only channel and Home routes are remembered", () => {
  assert.deepEqual(spotForRoute(home), { kind: "home" });
  assert.deepEqual(
    spotForRoute({
      view: "channel",
      channelId: "c",
      threadId: "t",
      messageId: null,
    }),
    { kind: "channel", channelId: "c", threadId: "t" },
  );
  assert.equal(
    spotForRoute({
      view: "agents",
      channelId: null,
      threadId: null,
      messageId: null,
    }),
    null,
  );
});

test("a missing anchor falls back to neighbours, then nearest by time", () => {
  const messages = [
    { id: "m1", createdAt: 10 },
    { id: "m2", createdAt: 20 },
    { id: "m4", createdAt: 40 },
  ];
  const saved = (overrides) => ({
    id: "m3",
    offset: 0,
    createdAt: 30,
    neighbors: [],
    ...overrides,
  });
  assert.deepEqual(
    readingAnchorCandidates(saved({ neighbors: ["m4"] }), messages),
    ["m3", "m4"],
  );
  // Equidistant: prefer the older survivor, never the newest by default.
  assert.deepEqual(readingAnchorCandidates(saved(), messages), ["m3", "m2"]);
  // Anchor older than the loaded window: nearest loaded is the oldest row.
  assert.deepEqual(readingAnchorCandidates(saved({ createdAt: 1 }), messages), [
    "m3",
    "m1",
  ]);
  assert.deepEqual(
    readingAnchorCandidates(saved({ createdAt: null }), messages),
    ["m3"],
  );
});

test("the anchor is restored once, only for the landed channel and scope", () => {
  resetLaunchSpotStateForTests();
  assert.equal(beginSpotScope("alpha", ALICE), true);
  assert.equal(beginSpotScope("alpha", ALICE), false);
  armSpotAnchor("alpha", ALICE, "general");
  setActiveSpotScope("alpha", BOB);
  assert.equal(consumeSpotAnchor("general"), false);
  setActiveSpotScope("alpha", ALICE);
  assert.equal(consumeSpotAnchor("random"), false);
  assert.equal(consumeSpotAnchor("general"), true);
  assert.equal(consumeSpotAnchor("general"), false);
  // A switched account gets its own first restore.
  assert.equal(beginSpotScope("alpha", BOB), true);
  resetLaunchSpotStateForTests();
});

test("a community switch's transitional Home never overwrites the outgoing spot", () => {
  resetLaunchSpotStateForTests();
  setActiveSpotScope("alpha", ALICE);
  freezeActiveSpot();
  assert.equal(isSpotFrozen("alpha", ALICE, "home"), true);
  // The incoming scope saves normally and the freeze is dropped.
  setActiveSpotScope("bravo", ALICE);
  assert.equal(isSpotFrozen("bravo", ALICE, "home"), false);
  setActiveSpotScope("alpha", ALICE);
  assert.equal(isSpotFrozen("alpha", ALICE, "home"), false);
  // A switch that never happened is released by opening a channel.
  freezeActiveSpot();
  assert.equal(isSpotFrozen("alpha", ALICE, "channel"), false);
  assert.equal(isSpotFrozen("alpha", ALICE, "home"), false);
  resetLaunchSpotStateForTests();
});

test("switching back to an account restores its own spot again", () => {
  resetLaunchSpotStateForTests();
  setActiveSpotScope("alpha", ALICE);
  assert.equal(beginSpotScope("alpha", ALICE), true);
  assert.equal(isSpotScopeSettled("alpha", ALICE), true);
  setActiveSpotScope("alpha", ALICE);
  assert.equal(beginSpotScope("alpha", ALICE), false);
  setActiveSpotScope("bravo", ALICE);
  assert.equal(isSpotScopeSettled("alpha", ALICE), false);
  assert.equal(beginSpotScope("bravo", ALICE), true);
  setActiveSpotScope("alpha", ALICE);
  assert.equal(beginSpotScope("alpha", ALICE), true);
  resetLaunchSpotStateForTests();
});
