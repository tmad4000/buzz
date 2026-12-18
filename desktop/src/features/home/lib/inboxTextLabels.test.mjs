import assert from "node:assert/strict";
import test from "node:test";
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";

import { discoverInboxTextLabels } from "./inboxTextLabels.ts";

const CHANNEL = "36411e44-0e2d-4cfe-bd6e-567eb169db9f";
const key = (n) => new Uint8Array(32).fill(n);
const VIEWER_SK = key(1);
const VIEWER = getPublicKey(VIEWER_SK);
const OTHER_SK = key(2);
const BRIDGE_SK = key(3);
const BRIDGE = getPublicKey(BRIDGE_SK);
const AGENT_SK = key(4);
const AGENT = getPublicKey(AGENT_SK);
const STRANGER_SK = key(5);

let at = 1_700_000_000;
const sign = (sk, kind, content, tags) =>
  finalizeEvent({ kind, content, tags, created_at: ++at }, sk);
const msg = (sk) => sign(sk, 9, "hello", [["h", CHANNEL]]);
const label = (
  sk,
  target,
  content,
  severity = "blocked",
  code = "agent.needs_ok",
) =>
  sign(sk, 7, content, [
    ["e", target.id],
    ["h", CHANNEL],
    ["buzz:label", "1", code, severity],
  ]);

function run(events, { owners = new Map() } = {}) {
  const byId = new Map(events.map((e) => [e.id, e]));
  return discoverInboxTextLabels({
    channelIds: [CHANNEL],
    currentPubkey: VIEWER,
    limit: 50,
    bridgeSigners: [BRIDGE],
    relaySelfPubkey: null,
    fetchEvents: async (filter) =>
      filter.ids
        ? filter.ids.map((id) => byId.get(id)).filter(Boolean)
        : events.filter((e) => filter.kinds.includes(e.kind)),
    fetchStructural: async (ids) =>
      events.filter(
        (e) =>
          e.kind === 5 &&
          e.tags.some((t) => t[0] === "e" && ids.includes(t[1])),
      ),
    lookupOwners: async () => owners,
  });
}

test("needs-you labels from trusted signers on the viewer's own messages become needs_action rows", async () => {
  const mine = msg(VIEWER_SK);
  const theirs = msg(OTHER_SK);
  const needsOk = label(BRIDGE_SK, mine, "Needs your OK");
  const events = [
    mine,
    theirs,
    needsOk,
    label(BRIDGE_SK, theirs, "Needs your OK"), // not the viewer's message
    label(STRANGER_SK, mine, "Blocked: nope"), // untrusted signer
    label(VIEWER_SK, mine, "Blocked: self"), // own label never pages self
  ];
  const { items } = await run(events);
  assert.deepEqual(
    items.map((i) => [i.id, i.category, i.content, i.channelId]),
    [[needsOk.id, "needs_action", "Needs your OK", CHANNEL]],
  );
  // No reply marker: the row is never a thread reply (no unread counting).
  assert.ok(items[0].tags.every((t) => t[0] !== "e" || t[3] === undefined));
});

test("owned agents page their owner; info labels and cleared labels do not", async () => {
  const mine = msg(VIEWER_SK);
  const agentLabel = label(AGENT_SK, mine, "Blocked: needs approval");
  const info = label(BRIDGE_SK, mine, "Superseded", "info");
  const mine2 = msg(VIEWER_SK);
  const cleared = label(BRIDGE_SK, mine2, "Needs your OK");
  const events = [
    mine,
    mine2,
    agentLabel,
    info,
    cleared,
    sign(BRIDGE_SK, 5, "", [["e", cleared.id]]),
  ];
  const { items } = await run(events, { owners: new Map([[AGENT, VIEWER]]) });
  assert.deepEqual(
    items.map((i) => i.id),
    [agentLabel.id],
  );
  assert.deepEqual((await run(events)).items, []);
});

test("a later non-blocking label from the same signer supersedes the inbox row", async () => {
  const mine = msg(VIEWER_SK);
  const events = [
    mine,
    label(BRIDGE_SK, mine, "Needs your OK"),
    label(BRIDGE_SK, mine, "Approved", "info"),
  ];
  assert.deepEqual((await run(events)).items, []);
});

test("forged signatures are dropped", async () => {
  const mine = msg(VIEWER_SK);
  const forged = {
    ...label(BRIDGE_SK, mine, "Needs your OK"),
    content: "Blocked: x",
  };
  assert.deepEqual((await run([mine, forged])).items, []);
});

test("an approve action pages the author even at warning severity", async () => {
  const mine = msg(VIEWER_SK);
  const approve = sign(BRIDGE_SK, 7, "Deploy waiting", [
    ["e", mine.id],
    ["h", CHANNEL],
    ["buzz:label", "1", "bridge.needs_ok", "warning"],
    ["buzz:label-action", "approve"],
  ]);
  assert.deepEqual(
    (await run([mine, approve])).items.map((i) => i.id),
    [approve.id],
  );
});
