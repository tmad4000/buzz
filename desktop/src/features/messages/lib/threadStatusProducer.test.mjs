import assert from "node:assert/strict";
import test from "node:test";

import { projectThreadStatus } from "./threadStatus.ts";
import { publishThreadStatus } from "./threadStatusProducer.ts";

// Binds the production producer (the live wrapper only injects relay I/O).
const hex = (c) => c.repeat(64);
const ME = hex("a");
const ROOT = hex("1");
const CHANNEL = "chan-under-test";
const trust = {
  members: new Set([ME]),
  ownerOf: () => undefined,
  bridgeSigners: [],
};

function relay({ duplicateOnce = false, stored = [] } = {}) {
  let seq = 0x500;
  const log = [];
  let failNext = duplicateOnce;
  return {
    log,
    events: [...stored],
    deps: {
      async sign(input) {
        return {
          ...input,
          id: (++seq).toString(16).padStart(64, "0"),
          pubkey: ME,
          created_at: input.createdAt ?? 1000 + seq,
          sig: "",
        };
      },
      async publish(event) {
        log.push(["publish", event]);
        if (event.kind === 7 && failNext) {
          failNext = false;
          throw new Error("duplicate: reaction already exists");
        }
      },
      async fetch(filter) {
        log.push(["fetch", filter]);
        return stored;
      },
    },
  };
}
const status = (id, state, prev = "none", at = 10) => ({
  id,
  pubkey: ME,
  kind: 7,
  created_at: at,
  sig: "",
  content: state === "done" ? "☑️" : "\u{1F535}",
  tags: [
    ["e", ROOT],
    ["h", CHANNEL],
    ["buzz:thread-status", "1", state],
    ["buzz:prev-status", prev],
  ],
});
const change = (state) => ({
  rootId: ROOT,
  channelId: CHANNEL,
  state,
  turn: [],
});

test("first status: prev none, no deletion", async () => {
  const r = relay();
  const returned = await publishThreadStatus(
    change("open"),
    undefined,
    ME,
    r.deps,
  );
  assert.equal(r.log.length, 1);
  const [, event] = r.log[0];
  assert.equal(returned, event);
  assert.deepEqual(
    event.tags.find((t) => t[0] === "buzz:prev-status"),
    ["buzz:prev-status", "none"],
  );
});

test("reusing my glyph supersedes my own event first; prev names the effective event, kind 5 never names the root", async () => {
  const done1 = status(hex("d"), "done", "none", 10);
  const reopen = status(hex("e"), "open", done1.id, 20);
  const current = projectThreadStatus(ROOT, CHANNEL, [done1, reopen], trust);
  const r = relay();
  await publishThreadStatus(change("done"), current, ME, r.deps);
  assert.deepEqual(
    r.log.map(([, e]) => e.kind),
    [5, 7],
  );
  const [, deletion] = r.log[0];
  assert.deepEqual(
    deletion.tags.filter((t) => t[0] === "e"),
    [["e", done1.id]],
  );
  assert.ok(!deletion.tags.some((t) => t[1] === ROOT));
  const [, next] = r.log[1];
  assert.deepEqual(
    next.tags.find((t) => t[0] === "buzz:prev-status"),
    ["buzz:prev-status", reopen.id],
  );
  // The deleted predecessor becomes "superseded", not a conflict.
  const after = projectThreadStatus(
    ROOT,
    CHANNEL,
    [done1, reopen, deletion, next],
    trust,
  );
  assert.equal(after.status, "done");
  assert.equal(after.conflict, false);
  assert.deepEqual(
    after.history.map((h) => h.superseded),
    [true, false, false],
  );
});

test("relay duplicate: supersede my unseen status event and retry once with the same prev", async () => {
  const unseen = status(hex("f"), "done", "none", 5);
  const plain = { ...status(hex("9"), "done"), tags: [["e", ROOT]] }; // a plain ☑️ reaction: never deleted
  const r = relay({ duplicateOnce: true, stored: [unseen, plain] });
  await publishThreadStatus(change("done"), undefined, ME, r.deps);
  assert.deepEqual(
    r.log.map(([k, e]) => (k === "fetch" ? "fetch" : e.kind)),
    [7, "fetch", 5, 7],
  );
  assert.deepEqual(
    r.log[2][1].tags.filter((t) => t[0] === "e"),
    [["e", unseen.id]],
  );
  assert.deepEqual(r.log[1][1].authors, [ME]);
});

test("relay duplicate from a plain reaction only: explain, delete nothing", async () => {
  const plain = { ...status(hex("9"), "done"), tags: [["e", ROOT]] };
  const r = relay({ duplicateOnce: true, stored: [plain] });
  await assert.rejects(
    publishThreadStatus(change("done"), undefined, ME, r.deps),
    /already reacted/,
  );
  assert.ok(!r.log.some(([, e]) => e?.kind === 5));
});

test("other relay errors propagate without retry", async () => {
  const r = relay();
  r.deps.publish = async () => {
    throw new Error("blocked: not a member");
  };
  await assert.rejects(
    publishThreadStatus(change("open"), undefined, ME, r.deps),
    /blocked/,
  );
});

test("a change sorts after the event it replaces, even within the same second", async () => {
  const open = status(hex("d"), "open", "none", 5_000);
  const current = projectThreadStatus(ROOT, CHANNEL, [open], trust);
  const r = relay();
  const next = await publishThreadStatus(
    change("in-progress"),
    current,
    ME,
    r.deps,
    () => 4_000,
  );
  assert.equal(next.created_at, 5_001);
  const later = await publishThreadStatus(
    change("done"),
    current,
    ME,
    r.deps,
    () => 9_000,
  );
  assert.equal(later.created_at, 9_000);
  const after = projectThreadStatus(ROOT, CHANNEL, [open, next], trust);
  assert.equal(after.effectiveEventId, next.id);
});
