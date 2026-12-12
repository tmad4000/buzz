import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildSplitGroups,
  isSignedSplitPart,
  MAX_SPLIT_PARTS,
  parseSplitTag,
  withoutSplitParts,
} from "./splitGroups.ts";
import { buildFlatTimelineEntries } from "./flatTimeline.ts";
import { buildFlatThreadEntries } from "./flatThreadView.ts";
import {
  buildMainTimelineEntries,
  buildThreadPanelData,
  buildThreadPanelIndex,
} from "./threadPanel.ts";
import { formatTimelineMessages } from "./formatTimelineMessages.ts";
const hex = (c) => c.repeat(64);
const AGENT = hex("a");
const OTHER = hex("b");
const ME = hex("c");
const ROOT = hex("1");
const ORIGINAL = hex("2");

const splitTag = (original, i, n) => [
  "buzz-split",
  "v1",
  original,
  `${i}`,
  `${n}`,
];

function message(id, createdAt, extra = {}) {
  return {
    id,
    createdAt,
    depth: 0,
    author: "agent",
    body: id,
    time: "",
    pubkey: AGENT,
    signerPubkey: AGENT,
    parentId: null,
    rootId: null,
    tags: [],
    ...extra,
  };
}

/** A part i of n replying directly to `parent` (default: the original). */
function part(id, createdAt, i, n, extra = {}) {
  const parent = extra.parentId ?? ORIGINAL;
  return message(id, createdAt, {
    parentId: parent,
    rootId: extra.rootId ?? parent,
    // Exact bridge shape (no p tags): h, reply ancestry, split tag.
    tags: [["h", "ch"], ["e", parent, "", "reply"], splitTag(ORIGINAL, i, n)],
    ...extra,
  });
}

test("parseSplitTag accepts only well-formed v1 tags", () => {
  assert.deepEqual(parseSplitTag([splitTag(ORIGINAL, 2, 3)]), {
    originalId: ORIGINAL,
    index: 2,
    total: 3,
  });
  for (const bad of [
    ["buzz-split", "v2", ORIGINAL, "2", "3"],
    ["buzz-split", "v1", "not-hex", "2", "3"],
    ["buzz-split", "v1", hex("e").toUpperCase(), "2", "3"],
    ["buzz-split", "v1", ORIGINAL, "1", "3"],
    ["buzz-split", "v1", ORIGINAL, "4", "3"],
    ["buzz-split", "v1", ORIGINAL, "02", "3"],
    ["buzz-split", "v1", ORIGINAL, "2.5", "3"],
    ["buzz-split", "v1", ORIGINAL, "2", `${MAX_SPLIT_PARTS + 1}`],
    ["buzz-split", "v1", ORIGINAL, "2"],
  ]) {
    assert.equal(parseSplitTag([bad]), null, JSON.stringify(bad));
  }
});

test("parts group by index regardless of timestamps", () => {
  const original = message(ORIGINAL, 10);
  const p3 = part(hex("3"), 11, 3, 3);
  const p2 = part(hex("4"), 12, 2, 3);
  const groups = buildSplitGroups([p3, original, p2]);
  const group = groups.byOriginalId.get(ORIGINAL);
  assert.deepEqual(
    group.parts.map((p) => [p.id, p.split.index]),
    [
      [hex("4"), 2],
      [hex("3"), 3],
    ],
  );
  assert.deepEqual(group.missing, []);
  assert.equal(group.parts[0].split.incomplete, false);
  assert.deepEqual([...groups.partIds].sort(), [hex("3"), hex("4")]);
});

test("a part signed by a key other than the original's effective author is not grouped", () => {
  const original = message(ORIGINAL, 10);
  const foreignSigner = part(hex("3"), 11, 2, 3, {
    signerPubkey: OTHER,
    pubkey: OTHER,
  });
  const groups = buildSplitGroups([original, foreignSigner]);
  assert.equal(groups.byOriginalId.size, 0);
  assert.equal(groups.partIds.size, 0);
});

test("the part's signer is compared with the original's effective author", () => {
  // A relay-delegated original (signed by another key, authored by the agent)
  // still accepts parts the agent signs itself.
  const original = message(ORIGINAL, 10, { signerPubkey: OTHER });
  const p2 = part(hex("3"), 11, 2, 2);
  assert.deepEqual([...buildSplitGroups([original, p2]).partIds], [hex("3")]);
});

test("parts sharing one created_at second order strictly by i", () => {
  const original = message(ORIGINAL, 10);
  // Ids sort opposite to i, so any id or arrival tiebreak would misorder.
  const p2 = part(hex("f"), 10, 2, 4);
  const p3 = part(hex("e"), 10, 3, 4);
  const p4 = part(hex("d"), 10, 4, 4);
  const group = buildSplitGroups([p4, original, p3, p2]).byOriginalId.get(
    ORIGINAL,
  );
  assert.deepEqual(
    group.parts.map((p) => p.split.index),
    [2, 3, 4],
  );
});

test("part 1 is the latest 40003; a same-second tie resolves to the lowest id", () => {
  const ev = (id, created_at, kind, tags, content) => ({
    id,
    pubkey: AGENT,
    created_at,
    kind,
    tags,
    content,
    sig: "",
  });
  const original = ev(ORIGINAL, 10, 9, [["h", "ch"]], "full original");
  // Exact bridge shape for part 1: tags exactly [h, e], no split tag.
  const editHigh = ev(
    hex("9"),
    20,
    40003,
    [
      ["h", "ch"],
      ["e", ORIGINAL],
    ],
    "part 1 (high id)",
  );
  const editLow = ev(
    hex("8"),
    20,
    40003,
    [
      ["h", "ch"],
      ["e", ORIGINAL],
    ],
    "part 1 (low id)",
  );
  const older = ev(
    hex("7"),
    15,
    40003,
    [
      ["h", "ch"],
      ["e", ORIGINAL],
    ],
    "older",
  );
  for (const order of [
    [original, editHigh, editLow, older],
    [original, older, editLow, editHigh],
  ]) {
    const [formatted] = formatTimelineMessages(order, null, ME, null);
    assert.equal(formatted.body, "part 1 (low id)");
  }
});

test("a part whose parent is not the original is not grouped", () => {
  const original = message(ORIGINAL, 10);
  const sibling = message(hex("9"), 10);
  const wrongParent = part(hex("3"), 11, 2, 2, { parentId: sibling.id });
  assert.equal(
    buildSplitGroups([original, sibling, wrongParent]).partIds.size,
    0,
  );
  // Original not loaded: nothing to group with.
  assert.equal(buildSplitGroups([part(hex("3"), 11, 2, 2)]).partIds.size, 0);
  // Broadcast replies are channel posts, never split parts.
  const broadcast = part(hex("5"), 11, 2, 2);
  broadcast.tags.push(["broadcast", "1"]);
  assert.equal(buildSplitGroups([original, broadcast]).partIds.size, 0);
});

test("gaps mark the group incomplete; duplicates and N mismatches stay replies", () => {
  const original = message(ORIGINAL, 10);
  const p2 = part(hex("3"), 11, 2, 4);
  const p2dup = part(hex("4"), 12, 2, 4);
  const p4 = part(hex("5"), 13, 4, 4);
  const wrongN = part(hex("6"), 14, 3, 5);
  const groups = buildSplitGroups([original, p4, p2dup, p2, wrongN]);
  const group = groups.byOriginalId.get(ORIGINAL);
  assert.deepEqual(
    group.parts.map((p) => p.id),
    [hex("3"), hex("5")],
  );
  assert.deepEqual(group.missing, [3]);
  assert.ok(group.parts.every((p) => p.split.incomplete));
  assert.equal(groups.partIds.has(hex("4")), false);
  assert.equal(groups.partIds.has(hex("6")), false);
});

test("annotated parts keep a stable identity across rebuilds", () => {
  const msgs = [message(ORIGINAL, 10), part(hex("3"), 11, 2, 2)];
  const a = buildSplitGroups(msgs).byOriginalId.get(ORIGINAL).parts[0];
  const b = buildSplitGroups(msgs).byOriginalId.get(ORIGINAL).parts[0];
  assert.equal(a, b);
});

test("main timeline: parts ride with the original; the summary stays relay-comparable", () => {
  const original = message(ORIGINAL, 10);
  const later = message(hex("8"), 20);
  const p3 = part(hex("3"), 30, 3, 3);
  const p2 = part(hex("4"), 31, 2, 3);
  const reply = message(hex("7"), 32, {
    parentId: ORIGINAL,
    rootId: ORIGINAL,
    pubkey: OTHER,
    signerPubkey: OTHER,
    tags: [["e", ORIGINAL, "", "reply"]],
  });
  const msgs = [original, later, p3, p2, reply];
  const relay = new Map([
    [
      ORIGINAL,
      {
        replyCount: 3,
        descendantCount: 3,
        lastReplyAt: 32,
        participantPubkeys: [OTHER, AGENT],
      },
    ],
  ]);
  const entries = buildMainTimelineEntries(msgs, undefined, relay);
  assert.deepEqual(
    entries.map((e) => e.message.id),
    [ORIGINAL, hex("8")],
  );
  assert.deepEqual(
    entries[0].splitParts.map((p) => p.id),
    [hex("4"), hex("3")],
  );
  // Relay-comparable total (2 parts + 1 reply); display layers subtract the
  // parts they render, so fetch and completeness checks stay consistent.
  assert.equal(entries[0].summary.replyCount, 3);
  assert.equal(entries[1].splitParts, undefined);
});

test("main timeline: a split with no other replies keeps a relay-comparable count", () => {
  const msgs = [message(ORIGINAL, 10), part(hex("3"), 11, 2, 2)];
  const [entry] = buildMainTimelineEntries(msgs, new Set([hex("3")]));
  assert.equal(entry.splitParts.length, 1);
  assert.equal(entry.summary.replyCount, 1);
});

test("main timeline: a foreign-signer part stays an ordinary counted reply", () => {
  const msgs = [
    message(ORIGINAL, 10),
    part(hex("3"), 11, 2, 2, { signerPubkey: OTHER, pubkey: OTHER }),
  ];
  const [entry] = buildMainTimelineEntries(msgs);
  assert.equal(entry.splitParts, undefined);
  assert.equal(entry.summary.replyCount, 1);
});

test("flat timeline: parts follow part 1 contiguously, ordered by index", () => {
  const original = message(ORIGINAL, 10);
  const between = message(hex("8"), 15, { pubkey: OTHER, signerPubkey: OTHER });
  const p3 = part(hex("3"), 12, 3, 3);
  const p2 = part(hex("4"), 20, 2, 3);
  const foreign = part(hex("5"), 13, 2, 3, {
    signerPubkey: OTHER,
    pubkey: OTHER,
  });
  const entries = buildFlatTimelineEntries([
    p2,
    between,
    original,
    p3,
    foreign,
  ]);
  assert.deepEqual(
    entries.map((e) => e.message.id),
    [ORIGINAL, hex("5"), hex("8")],
  );
  assert.deepEqual(
    entries[0].splitParts.map((p) => [p.id, p.depth]),
    [
      [hex("4"), 0],
      [hex("3"), 0],
    ],
  );
});

test("thread panel: a reply original carries its parts, which are not children", () => {
  const root = message(ROOT, 1, { pubkey: OTHER, signerPubkey: OTHER });
  const original = message(ORIGINAL, 10, {
    parentId: ROOT,
    rootId: ROOT,
    tags: [["e", ROOT, "", "reply"]],
  });
  const partTags = (i) => [
    ["e", ROOT, "", "root"],
    ["e", ORIGINAL, "", "reply"],
    splitTag(ORIGINAL, i, 3),
  ];
  const p3 = part(hex("3"), 11, 3, 3, { rootId: ROOT, tags: partTags(3) });
  const p2 = part(hex("4"), 12, 2, 3, { rootId: ROOT, tags: partTags(2) });
  const later = message(hex("7"), 13, {
    parentId: ROOT,
    rootId: ROOT,
    pubkey: OTHER,
    signerPubkey: OTHER,
    tags: [["e", ROOT, "", "reply"]],
  });
  const msgs = [root, original, p3, p2, later];
  const unread = new Set([hex("3"), hex("4"), hex("7")]);
  const index = buildThreadPanelIndex(msgs, unread);
  const rootStats = index.descendantStatsByMessageId.get(ROOT);
  assert.equal(rootStats.descendantCount, 2);
  assert.equal(rootStats.unreadDescendantCount, 1);
  assert.equal(index.directChildrenByParentId.has(ORIGINAL), false);

  const data = buildThreadPanelData(msgs, ROOT, null, new Set());
  assert.deepEqual(
    data.visibleReplies.map((e) => e.message.id),
    [ORIGINAL, hex("7")],
  );
  assert.equal(data.visibleReplies[0].summary, null);
  assert.deepEqual(
    data.visibleReplies[0].splitParts.map((p) => [p.id, p.depth]),
    [
      [hex("4"), 1],
      [hex("3"), 1],
    ],
  );
  assert.deepEqual(
    buildFlatThreadEntries(index, ROOT).map((e) => [
      e.message.id,
      e.splitParts?.map((p) => p.id),
    ]),
    [
      [ORIGINAL, [hex("4"), hex("3")]],
      [hex("7"), undefined],
    ],
  );
});

test("thread panel: the head's own parts never appear as replies", () => {
  const msgs = [
    message(ORIGINAL, 10),
    part(hex("3"), 11, 2, 2),
    message(hex("7"), 12, {
      parentId: ORIGINAL,
      rootId: ORIGINAL,
      pubkey: OTHER,
      signerPubkey: OTHER,
      tags: [["e", ORIGINAL, "", "reply"]],
    }),
  ];
  const data = buildThreadPanelData(msgs, ORIGINAL, null, new Set());
  assert.deepEqual(
    data.visibleReplies.map((e) => e.message.id),
    [hex("7")],
  );
  assert.equal(data.totalReplyCount, 1);
});

test("deleting a part (kind 5) removes it from the group and leaves a gap", () => {
  const ev = (id, created_at, kind, tags, pubkey = AGENT, content = id) => ({
    id,
    pubkey,
    created_at,
    kind,
    tags,
    content,
    sig: "",
  });
  const events = [
    ev(ORIGINAL, 10, 9, [["h", "ch"]]),
    ev(hex("3"), 11, 9, [
      ["h", "ch"],
      ["e", ORIGINAL, "", "reply"],
      splitTag(ORIGINAL, 2, 3),
    ]),
    ev(hex("4"), 12, 9, [
      ["h", "ch"],
      ["e", ORIGINAL, "", "reply"],
      splitTag(ORIGINAL, 3, 3),
    ]),
  ];
  const before = buildSplitGroups(
    formatTimelineMessages(events, null, ME, null),
  );
  assert.deepEqual(before.byOriginalId.get(ORIGINAL).missing, []);
  const deletion = ev(hex("6"), 13, 5, [["e", hex("3")]]);
  const after = buildSplitGroups(
    formatTimelineMessages([...events, deletion], null, ME, null),
  );
  const group = after.byOriginalId.get(ORIGINAL);
  assert.deepEqual(
    group.parts.map((p) => p.id),
    [hex("4")],
  );
  assert.deepEqual(group.missing, [2]);
  assert.equal(group.parts[0].split.incomplete, true);
});

test("live paths suppress only validated parts; forged or unverifiable tags fail open", () => {
  const raw = (pubkey, tags) => ({ pubkey, tags });
  const original = raw(AGENT, [["h", "ch"]]);
  const partTags = [
    ["h", "ch"],
    ["p", ME],
    ["e", ORIGINAL, "", "reply"],
    splitTag(ORIGINAL, 2, 2),
  ];
  const find = (id) => (id === ORIGINAL ? original : undefined);
  assert.equal(isSignedSplitPart(raw(AGENT, partTags), find), true);
  // Same tag from another key (e.g. to silence a mention): not a part.
  assert.equal(isSignedSplitPart(raw(OTHER, partTags), find), false);
  // Original not known on this device: fail open, treat as a normal reply.
  assert.equal(
    isSignedSplitPart(raw(AGENT, partTags), () => undefined),
    false,
  );
  // A tag naming some other event than the parent is not a part.
  const mismatched = [...partTags.slice(0, 3), splitTag(hex("9"), 2, 2)];
  assert.equal(isSignedSplitPart(raw(AGENT, mismatched), find), false);
  // Relay-delegated events must also agree on the actor.
  const relayOriginal = raw(OTHER, [["actor", AGENT]]);
  const relayPart = raw(OTHER, [...partTags, ["actor", hex("d")]]);
  assert.equal(
    isSignedSplitPart(relayPart, () => relayOriginal),
    false,
  );
});

test("a forged part keeps its own unread accounting; a valid one inherits the original's", () => {
  const original = message(ORIGINAL, 10);
  const valid = part(hex("3"), 11, 2, 3);
  const forged = part(hex("4"), 12, 3, 3, {
    pubkey: OTHER,
    signerPubkey: OTHER,
  });
  const msgs = [original, valid, forged];
  const counted = withoutSplitParts(msgs, buildSplitGroups(msgs));
  assert.deepEqual(
    counted.map((m) => m.id),
    [ORIGINAL, hex("4")],
  );
  assert.equal(withoutSplitParts(msgs, buildSplitGroups([])), msgs);
});

test("a reply to a part hangs under the original, after the group, and counts once", () => {
  const root = message(ROOT, 1, { pubkey: OTHER, signerPubkey: OTHER });
  const original = message(ORIGINAL, 10, {
    parentId: ROOT,
    rootId: ROOT,
    tags: [["e", ROOT, "", "reply"]],
  });
  const p2 = part(hex("3"), 11, 2, 2, {
    rootId: ROOT,
    tags: [
      ["e", ROOT, "", "root"],
      ["e", ORIGINAL, "", "reply"],
      splitTag(ORIGINAL, 2, 2),
    ],
  });
  const toPart = message(hex("7"), 12, {
    parentId: hex("3"),
    rootId: ROOT,
    pubkey: OTHER,
    signerPubkey: OTHER,
    tags: [
      ["e", ROOT, "", "root"],
      ["e", hex("3"), "", "reply"],
    ],
  });
  const msgs = [root, original, p2, toPart];
  const index = buildThreadPanelIndex(msgs);
  assert.equal(index.descendantStatsByMessageId.get(ROOT).descendantCount, 2);
  assert.equal(
    index.descendantStatsByMessageId.get(ORIGINAL).descendantCount,
    1,
  );
  const data = buildThreadPanelData(msgs, ROOT, null, new Set([ORIGINAL]));
  assert.deepEqual(
    data.visibleReplies.map((e) => [e.message.id, e.message.depth]),
    [
      [ORIGINAL, 1],
      [hex("7"), 2],
    ],
  );
  assert.deepEqual(
    data.visibleReplies[0].splitParts.map((p) => p.id),
    [hex("3")],
  );
  // Signed references are untouched: the reply still names the part.
  assert.equal(data.visibleReplies[1].message.parentId, hex("3"));
  assert.deepEqual(
    buildFlatThreadEntries(index, ROOT).map((e) => e.message.id),
    [ORIGINAL, hex("7")],
  );
});
