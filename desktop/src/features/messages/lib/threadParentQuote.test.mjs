import assert from "node:assert/strict";
import { test } from "node:test";
import {
  explicitReplyQuote,
  needsParentQuote,
  threadParentQuote,
} from "./threadParentQuote.ts";
import { threadForkLayout } from "./threadTreeLayout.ts";

const parent = {
  id: "parent",
  tags: [["h", "channel"]],
  body: "Latest edited first line\nPrivate second line",
  author: "Paseo",
};
const messages = new Map([[parent.id, parent]]);
const reply = {
  id: "child",
  parentId: "presentation-parent",
  rootId: "presentation-root",
  tags: [
    ["h", "channel"],
    ["e", "root", "", "root"],
    ["e", "parent", "", "reply"],
  ],
};
test("native nested reply quotes only the parent's current first line, independent of presentation depth", () => {
  assert.deepEqual(threadParentQuote(reply, messages, "channel"), {
    parentId: "parent",
    rootId: "root",
    parentLoaded: true,
    parentAuthor: "Paseo",
    excerpt: "Latest edited first line",
  });
});
test("root replies, self references and messages without native reply tags have no quote", () => {
  for (const message of [
    { ...reply, tags: [["e", "root", "", "reply"]] },
    { ...reply, id: "parent" },
    { ...reply, tags: [] },
  ])
    assert.equal(threadParentQuote(message, messages, "channel"), null);
});
test("unloaded and nontext parents keep exact native jump identity without inventing a quote", () => {
  assert.equal(
    threadParentQuote(reply, new Map(), "channel").excerpt,
    "reply to earlier message",
  );
  assert.equal(
    threadParentQuote(
      reply,
      new Map([["parent", { ...parent, body: "\nattachment" }]]),
      "channel",
    ).excerpt,
    "Message without text",
  );
});
test("cross-channel or ambiguous channel tags never expose a parent chip", () => {
  assert.equal(threadParentQuote(reply, messages, "another"), null);
  assert.equal(
    threadParentQuote(
      { ...reply, tags: [...reply.tags, ["h", "channel"]] },
      messages,
      "channel",
    ),
    null,
  );
});

test("conflicting or duplicate ancestry never asserts a jump; out-of-scope loaded parents become neutral stubs", () => {
  for (const tag of [
    ["e", "other", "", "reply"],
    ["e", "other", "", "root"],
    ["e", "parent", "", "reply"],
    ["e", "root", "", "root"],
  ])
    assert.equal(
      threadParentQuote(
        { ...reply, tags: [...reply.tags, tag] },
        messages,
        "channel",
      ),
      null,
    );
  assert.equal(
    threadParentQuote({ ...reply, kind: 40003 }, messages, "channel"),
    null,
  );
  for (const candidate of [
    { ...parent, tags: [["h", "other"]] },
    {
      ...parent,
      tags: [
        ["h", "channel"],
        ["h", "channel"],
      ],
    },
    { ...parent, id: "wrong" },
  ]) {
    const quote = threadParentQuote(
      reply,
      new Map([["parent", candidate]]),
      "channel",
    );
    assert.equal(quote.parentLoaded, false);
    assert.equal(quote.parentAuthor, undefined);
    assert.equal(quote.excerpt, "reply to earlier message");
  }
});

const rows = (...edges) =>
  edges.map(([id, parentId], index) => ({
    id,
    parentId,
    createdAt: index + 1,
  }));
const quoted = (ordered, placements) =>
  ordered
    .filter((row, index) =>
      needsParentQuote(
        row,
        "root",
        ordered[index - 1]?.id ?? null,
        placements?.get(row.id),
      ),
    )
    .map(({ id }) => id);

test("a strict chain needs no quote, flat or nested", () => {
  const chain = rows(["a", "root"], ["b", "a"], ["c", "b"], ["d", "c"]);
  assert.deepEqual(quoted(chain), []);
  assert.deepEqual(quoted(chain, threadForkLayout(chain, "root", 3)), []);
});

test("flat quotes only a reply whose parent is neither the root nor just above", () => {
  const flat = rows(
    ["a", "root"],
    ["b", "root"],
    ["late", "a"],
    ["next", "late"],
  );
  assert.deepEqual(quoted(flat), ["late"]);
});

test("nested quotes a second leaf sibling but not rows inside a fork's block", () => {
  const leaves = rows(
    ["q", "root"],
    ["ack", "q"],
    ["answer", "q"],
    ["f", "answer"],
  );
  assert.deepEqual(quoted(leaves, threadForkLayout(leaves, "root", 3)), [
    "answer",
  ]);
  const fork = rows(
    ["m", "root"],
    ["a", "m"],
    ["a1", "a"],
    ["b", "m"],
    ["b1", "b"],
  );
  assert.deepEqual(quoted(fork, threadForkLayout(fork, "root", 3)), []);
  assert.deepEqual(
    quoted(fork, threadForkLayout(fork, "root", 0)),
    ["b"],
    "a clamped fork's later conversation needs one",
  );
});

test("folded rows above break adjacency", () => {
  const placement = threadForkLayout(
    rows(["a", "root"], ["b", "a"]),
    "root",
    3,
  );
  assert.equal(
    needsParentQuote({ parentId: "a" }, "root", null, placement.get("b")),
    true,
  );
});

test("explicit root replies quote the native root without changing the historical nested-only view", () => {
  const direct = {
    ...reply,
    tags: [
      ["h", "channel"],
      ["e", "parent", "", "reply"],
    ],
  };
  assert.equal(threadParentQuote(direct, messages, "channel"), null);
  assert.deepEqual(explicitReplyQuote(direct, messages, "channel"), {
    parentId: "parent",
    rootId: "parent",
    parentLoaded: true,
    parentAuthor: "Paseo",
    excerpt: "Latest edited first line",
  });
  assert.equal(explicitReplyQuote(direct, messages, "other"), null);
  const missing = explicitReplyQuote(direct, new Map(), "channel");
  assert.equal(missing.parentAuthor, undefined);
  assert.equal(missing.parentLoaded, false);
});
