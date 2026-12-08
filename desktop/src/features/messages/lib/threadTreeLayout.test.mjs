import assert from "node:assert/strict";
import test from "node:test";

import {
  getThreadReplyAvatarCenterRem,
  getThreadReplyAvatarCenterYRem,
  getThreadReplyConnectorLayout,
  getThreadReplyDescendantRailStartYRem,
  getThreadReplyIndentRem,
  threadForkLayout,
  threadReplyLength,
} from "./threadTreeLayout.ts";

test("getThreadReplyIndentRem uses a visible Tailwind spacing step", () => {
  assert.equal(getThreadReplyIndentRem(0), 0);
  assert.equal(getThreadReplyIndentRem(1), 0);
  assert.equal(getThreadReplyIndentRem(2), 2.25);
  assert.equal(getThreadReplyIndentRem(3), 4.5);
});

test("avatar center helpers expose the rail anchor points", () => {
  assert.equal(getThreadReplyAvatarCenterRem(0), 1.875);
  assert.equal(getThreadReplyAvatarCenterRem(1), 1.875);
  assert.equal(getThreadReplyAvatarCenterRem(2), 4.125);
  assert.equal(getThreadReplyAvatarCenterYRem(), 1.375);
  assert.equal(getThreadReplyDescendantRailStartYRem(), 2.75);
});

test("getThreadReplyConnectorLayout stops before the child avatar edge", () => {
  assert.equal(getThreadReplyConnectorLayout(0), null);
  assert.equal(getThreadReplyConnectorLayout(1), null);
  assert.deepEqual(getThreadReplyConnectorLayout(2), {
    childOffsetRem: 4.125,
    heightRem: 1.375,
    parentOffsetRem: 1.875,
    widthRem: 0.875,
  });
  assert.deepEqual(getThreadReplyConnectorLayout(3), {
    childOffsetRem: 6.375,
    heightRem: 1.375,
    parentOffsetRem: 4.125,
    widthRem: 0.875,
  });
});

test("getThreadReplyConnectorLayout clamps very deep replies to the visible rail", () => {
  assert.deepEqual(getThreadReplyConnectorLayout(99), {
    childOffsetRem: 8.625,
    heightRem: 1.375,
    parentOffsetRem: 6.375,
    widthRem: 0.875,
  });
});

test("threadReplyLength formats rem values for inline styles", () => {
  assert.equal(threadReplyLength(0), "0");
  assert.equal(threadReplyLength(1.75), "1.75rem");
  assert.equal(threadReplyLength(-0.125), "-0.125rem");
});

// The phone port (thread_fork_layout_test.dart, iPhone build 6 line) asserts the
// same six vectors; keep the two in step.
const thread = (...edges) =>
  edges.map(([id, parentId], index) => ({
    id,
    parentId,
    createdAt: index + 1,
  }));
const levels = (edges, cap = 3) =>
  Object.fromEntries(
    [...threadForkLayout(thread(...edges), "root", cap)].map(
      ([id, { level }]) => [id, level],
    ),
  );

test("fork vector 1: a chain of eight stays in one column", () => {
  const edges = Array.from({ length: 8 }, (_, index) => [
    `c${index}`,
    index === 0 ? "root" : `c${index - 1}`,
  ]);
  assert.deepEqual([...new Set(Object.values(levels(edges)))], [0]);
});

test("fork vector 2: an acknowledgement beside an answer does not indent", () => {
  assert.deepEqual(
    levels([
      ["question", "root"],
      ["ack", "question"],
      ["answer", "question"],
      ["followup", "answer"],
    ]),
    { question: 0, ack: 0, answer: 0, followup: 0 },
  );
});

test("fork vector 3: two conversations under one message indent once", () => {
  assert.deepEqual(
    levels([
      ["m", "root"],
      ["a", "m"],
      ["b", "m"],
      ["a1", "a"],
      ["b1", "b"],
      ["a2", "a1"],
    ]),
    { m: 0, a: 1, b: 1, a1: 1, b1: 1, a2: 1 },
  );
});

test("a late reply that makes a second conversation indents both, once", () => {
  const before = [
    ["m", "root"],
    ["a", "m"],
    ["b", "m"],
    ["a1", "a"],
  ];
  // One conversation under m: nothing indents, b is an acknowledgement.
  assert.deepEqual(levels(before), { m: 0, a: 0, b: 0, a1: 0 });
  // b gains its own reply: m is now a fork, and both branches move one step.
  assert.deepEqual(levels([...before, ["b1", "b"]]), {
    m: 0,
    a: 1,
    b: 1,
    a1: 1,
    b1: 1,
  });
});

test("fork vector 4: the real five-hop shape needs one step", () => {
  const result = levels([
    ["A", "root"],
    ["H", "A"],
    ["A1", "H"],
    ["A2", "H"],
    ["H3", "H"],
    ["H4", "H"],
    ["A3", "H3"],
    ["H5", "H3"],
    ["A5", "H5"],
    ["A4", "H4"],
  ]);
  assert.equal(Math.max(...Object.values(result)), 1);
  assert.deepEqual([result.A, result.H, result.H3, result.A5], [0, 0, 1, 1]);
});

const forks = (depth) => {
  const edges = [["f0", "root"]];
  for (let i = 0; i < depth; i++)
    edges.push([`s${i}`, `f${i}`], [`f${i + 1}`, `f${i}`], [`s${i}r`, `s${i}`]);
  edges.push(["end", `f${depth}`]);
  return edges;
};

test("fork vector 5: nested forks step to the cap and then clamp", () => {
  const four = threadForkLayout(thread(...forks(4)), "root", 3);
  assert.deepEqual(
    ["f1", "f2", "f3", "f4"].map((id) => four.get(id).level),
    [1, 2, 3, 3],
  );
  assert.deepEqual(
    ["f1", "f3", "f4"].map((id) => four.get(id).clamped),
    [false, false, true],
  );
  assert.equal(four.get("f4").inParentBlock, false);
  assert.equal(levels(forks(4), 2).f3, 2);
});

test("fork vector 6: the root never counts as a fork", () => {
  assert.deepEqual(
    levels([
      ["a", "root"],
      ["b", "root"],
      ["a1", "a"],
      ["b1", "b"],
    ]),
    { a: 0, b: 0, a1: 0, b1: 0 },
  );
});

test("a break starts each later conversation under a fork, in time order", () => {
  const placed = threadForkLayout(
    thread(["m", "root"], ["a", "m"], ["b", "m"], ["a1", "a"], ["b1", "b"]),
    "root",
    3,
  );
  assert.deepEqual(
    [...placed].filter(([, p]) => p.startsConversation).map(([id]) => id),
    ["b"],
  );
});

test("unloaded parents and cycles stay in the base column", () => {
  assert.deepEqual(
    levels([
      ["orphan", "missing"],
      ["child", "orphan"],
      ["x", "y"],
      ["y", "x"],
    ]),
    { orphan: 0, child: 0, x: 0, y: 0 },
  );
});
