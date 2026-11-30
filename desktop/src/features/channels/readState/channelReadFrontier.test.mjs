import assert from "node:assert/strict";
import test from "node:test";
import { channelReadKey, channelTopReadKey } from "./channelReadFrontier.ts";
import { ReadStateManager } from "./readStateManager.ts";

const PUBKEY = "a".repeat(64);
const REPLY = `msg:${"b".repeat(64)}`;

function makeStorage() {
  const store = new Map();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
}

globalThis.window = {
  localStorage: makeStorage(),
  clearTimeout,
  setTimeout: () => 0,
  addEventListener() {},
  removeEventListener() {},
  __TAURI_INTERNALS__: {
    invoke: async (_command, args) => args.plaintext ?? args.ciphertext,
  },
};
globalThis.document = {
  visibilityState: "visible",
  addEventListener() {},
  removeEventListener() {},
};
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  get: () => globalThis.window.localStorage,
});

let serial = 0;
/** A device's read-state event; any build may have written it. */
function blob(clientId, contexts, createdAt = Math.floor(Date.now() / 1_000)) {
  serial += 1;
  return {
    id: serial.toString(16).padStart(64, "0"),
    pubkey: PUBKEY,
    kind: 30078,
    created_at: createdAt,
    content: JSON.stringify({ v: 1, client_id: clientId, contexts }),
    tags: [
      ["d", `read-state:${clientId}`],
      ["t", "read-state"],
    ],
    sig: "",
  };
}

async function device(events = [], fetchEvents) {
  window.localStorage = makeStorage();
  let live;
  const manager = new ReadStateManager(PUBKEY, {
    fetchEvents: fetchEvents ?? (async () => events),
    publishEvent: async () => {},
    subscribeInteractive: async (_filter, onEvent) => {
      live = onEvent;
      return () => {};
    },
  });
  manager.setContextParentResolver((context) =>
    context === REPLY ? "general" : null,
  );
  await manager.initialize();
  const settle = async () => {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  };
  return {
    manager,
    adopt: async (ids = ["general"]) => {
      manager.adoptChannels(ids);
      await settle();
    },
    receive: async (event) => {
      live(event);
      await settle();
    },
  };
}

test("an older device opening a channel cannot clear it here", async () => {
  const { manager, adopt, receive } = await device([
    blob("old", { general: 100 }),
  ]);
  await adopt();
  assert.equal(manager.getEffectiveTimestamp("general"), 100, "baseline kept");
  await receive(blob("old", { general: 900 }));
  assert.equal(manager.getEffectiveTimestamp("general"), 100);
  assert.equal(manager.getOwnTimestamp("general"), 100);
  assert.equal(
    manager.getEffectiveTimestamp(REPLY),
    100,
    "nor fold over its thread replies",
  );
  manager.destroy();
});

test("an older device never clears a channel that had no position", async () => {
  const { manager, adopt, receive } = await device();
  await adopt();
  assert.equal(manager.getEffectiveTimestamp("general"), null);
  await receive(blob("old", { general: 900 }));
  assert.equal(manager.getEffectiveTimestamp("general"), null);
  manager.destroy();
});

test("a device that upgrades later keeps the position another device adopted", async () => {
  const { manager, adopt } = await device([
    blob("new", { [channelReadKey("general")]: 100 }),
    blob("old", { general: 900 }),
  ]);
  await adopt();
  assert.equal(manager.getEffectiveTimestamp("general"), 100);
  manager.destroy();
});

test("a deliberate read syncs to new devices and keeps older ones in step", async () => {
  const { manager, adopt, receive } = await device();
  await adopt();
  await receive(blob("new", { [channelReadKey("general")]: 500 }));
  assert.equal(manager.getEffectiveTimestamp("general"), 500);
  manager.markContextRead("general", 700);
  assert.equal(manager.getOwnTimestamp("general"), 700);
  assert.equal(manager.getOwnTimestamp(channelReadKey("general")), 700);
  assert.equal(manager.effectiveState.get("general"), 700, "legacy key");
  manager.destroy();
});

test("the top-level position covers messages but no reply", async () => {
  const { manager, adopt } = await device([blob("old", { general: 100 })]);
  await adopt();
  manager.markChannelTopRead("general", 300);
  assert.equal(manager.getEffectiveTimestamp("general"), 300);
  assert.equal(manager.getOwnTimestamp("general"), 100);
  assert.equal(manager.getEffectiveTimestamp(REPLY), 100);
  assert.equal(manager.getOwnTimestamp(channelTopReadKey("general")), 300);
  manager.destroy();
});

test("adoption waits for a complete fetch", async () => {
  let online = true;
  const { manager, adopt } = await device([], async () => {
    if (!online) throw new Error("offline");
    return [blob("old", { general: 100 })];
  });
  online = false;
  await adopt();
  assert.equal(manager.effectiveState.has(channelReadKey("general")), false);
  assert.equal(manager.getEffectiveTimestamp("general"), 100);
  manager.destroy();
});

test("the adopted position is published so it outlives the legacy marker", async () => {
  const { manager, adopt } = await device([blob("old", { general: 100 })]);
  await adopt(["general", "fresh"]);
  const contexts = manager.currentContexts();
  assert.equal(contexts[channelReadKey("general")], 100);
  assert.equal(contexts[channelReadKey("fresh")], 1);
  manager.destroy();
});
