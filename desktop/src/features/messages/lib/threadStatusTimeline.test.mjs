import assert from "node:assert/strict";
import test from "node:test";

import { formatTimelineMessages } from "./formatTimelineMessages.ts";
import { buildThreadStatusEvent } from "./threadStatus.ts";

// Binds the production timeline seam: status events never become reaction
// pills (valid, invalid or untrusted) and trusted ones land on the root only.
const CHANNEL = "36411e44-0e2d-4cfe-bd6e-567eb169db9f";
const hex = (c) => c.repeat(64);
const AUTHOR = hex("a");
const MEMBER = hex("b");
const STRANGER = hex("c");
const ROOT = hex("1");
const REPLY = hex("2");
let seq = 0x100;
const nextId = () => (++seq).toString(16).padStart(64, "0");
const members = [AUTHOR, MEMBER].map((pubkey) => ({
  pubkey,
  role: "member",
  isAgent: false,
  joinedAt: "2026-01-01T00:00:00Z",
  displayName: null,
}));

const root = {
  id: ROOT,
  pubkey: AUTHOR,
  kind: 9,
  created_at: 1_700_000_000,
  content: "ship the thing",
  tags: [["h", CHANNEL]],
  sig: "",
};
const reply = {
  id: REPLY,
  pubkey: MEMBER,
  kind: 9,
  created_at: 1_700_000_010,
  content: "on it",
  tags: [
    ["h", CHANNEL],
    ["e", ROOT, "", "root"],
    ["e", ROOT, "", "reply"],
  ],
  sig: "",
};
function status(
  signer,
  state,
  { target = ROOT, prev = null, at = 1_700_000_100, turn } = {},
) {
  return {
    id: nextId(),
    pubkey: signer,
    created_at: at,
    sig: "",
    ...buildThreadStatusEvent({
      rootId: target,
      channelId: CHANNEL,
      state,
      prevEventId: prev,
      turn,
    }),
  };
}
const plainReaction = (signer, emoji, target = ROOT) => ({
  id: nextId(),
  pubkey: signer,
  kind: 7,
  created_at: 1_700_000_050,
  content: emoji,
  tags: [["e", target]],
  sig: "",
});
const format = (events, roster = members) =>
  formatTimelineMessages(
    [root, reply, ...events],
    null,
    AUTHOR,
    null,
    {},
    roster ?? undefined,
  );

test("a trusted status projects onto the root and is not a reaction", () => {
  const set = status(MEMBER, "in-progress", { turn: [MEMBER] });
  const [rootRow] = format([set, plainReaction(MEMBER, "👍")]);
  assert.equal(rootRow.threadStatus?.status, "in-progress");
  assert.deepEqual(rootRow.threadStatus?.turn, [MEMBER]);
  assert.deepEqual(
    rootRow.reactions?.map((reaction) => [reaction.emoji, reaction.count]),
    [["👍", 1]],
  );
});

test("untrusted and invalid status events are neither status nor reactions", () => {
  const untrusted = status(STRANGER, "done");
  const invalid = {
    ...status(MEMBER, "done"),
    tags: [
      ["e", ROOT],
      ["h", CHANNEL],
      ["buzz:thread-status", "1", "done"],
    ],
  };
  const [rootRow] = format([untrusted, invalid]);
  assert.equal(rootRow.threadStatus, undefined);
  assert.deepEqual(rootRow.reactions ?? [], []);
});

test("a status aimed at a reply is not a thread status and not a reaction", () => {
  const onReply = status(MEMBER, "done", { target: REPLY });
  const [rootRow, replyRow] = format([onReply]);
  assert.equal(replyRow.parentId, ROOT);
  assert.equal(rootRow.threadStatus, undefined);
  assert.equal(replyRow.threadStatus, undefined);
  assert.deepEqual(replyRow.reactions ?? [], []);
});

test("unknown membership fails closed", () => {
  const [rootRow] = format([status(MEMBER, "done")], null);
  assert.equal(rootRow.threadStatus, undefined);
});

test("a later supersede keeps the history and the newest state wins", () => {
  const first = status(MEMBER, "done", { at: 1_700_000_100 });
  const reopen = status(AUTHOR, "open", { prev: first.id, at: 1_700_000_200 });
  const del = {
    id: nextId(),
    pubkey: MEMBER,
    kind: 5,
    created_at: 1_700_000_250,
    content: "",
    tags: [
      ["e", first.id],
      ["k", "7"],
    ],
    sig: "",
  };
  const again = status(MEMBER, "done", { prev: reopen.id, at: 1_700_000_300 });
  const [rootRow] = format([first, reopen, del, again]);
  assert.equal(rootRow.threadStatus?.status, "done");
  assert.equal(rootRow.threadStatus?.conflict, false);
  assert.deepEqual(
    rootRow.threadStatus?.history.map((entry) => [
      entry.status,
      entry.superseded,
    ]),
    [
      ["done", true],
      ["open", false],
      ["done", false],
    ],
  );
});
