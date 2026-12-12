import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";

import { buildMainTimelineEntries } from "../lib/threadPanel.ts";
import { splitPartLabel } from "../lib/splitGroups.ts";

// Bind the production components: transpile the real MessageRowItem and
// SplitPartRows declarations, replacing only the heavy leaf MessageRow.
function declarationOf(file, name) {
  const source = ts.createSourceFile(
    file,
    readFileSync(new URL(`./${file}`, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let found;
  ts.forEachChild(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name)
      found = node;
  });
  assert.ok(found, `${name} in ${file}`);
  return ts.transpile(found.getText(source).replace(/^export\s+/, ""), {
    jsx: ts.JsxEmit.React,
    target: ts.ScriptTarget.ES2022,
  });
}

const leafProps = [];
function LeafRow(props) {
  leafProps.push(props);
  return React.createElement(
    "article",
    {
      "data-message-id": props.message.id,
      "data-continuation": String(Boolean(props.isContinuation)),
      "data-unread": String(props.isUnread),
    },
    React.createElement("p", null, props.message.body),
    React.createElement(
      "button",
      { type: "button", onClick: () => props.onReply?.(props.message) },
      `Reply to ${props.message.body}`,
    ),
    props.onDelete
      ? React.createElement("button", { type: "button" }, "Delete")
      : null,
  );
}

const SplitPartRows = new Function(
  "React",
  "MessageRow",
  "canManageMessageForCurrentUser",
  "splitPartLabel",
  `${declarationOf("SplitPartRows.tsx", "SplitPartRows")};return SplitPartRows;`,
)(
  React,
  LeafRow,
  (message, currentPubkey) => message.pubkey === currentPubkey,
  splitPartLabel,
);

const MessageRowItem = new Function(
  "React",
  "useTimelineView",
  "useVisibleThreadReplies",
  "useAppShell",
  "isChannelRow",
  "canManageMessageForCurrentUser",
  "cn",
  "MessageRow",
  "TimelineReplyChip",
  "MessageThreadSummaryRow",
  "THREAD_REPLY_ROW_MARGIN_INLINE_REM",
  "SplitPartRows",
  `${declarationOf("TimelineMessageRow.tsx", "MessageRowItem")};return MessageRowItem;`,
)(
  React,
  () => ({ mode: "channels" }),
  () => {},
  () => ({ readMode: "explicit" }),
  () => true,
  () => false,
  (...values) => values.filter(Boolean).join(" "),
  LeafRow,
  () => null,
  () => React.createElement("button", { type: "button" }, "1 reply"),
  0,
  SplitPartRows,
);

const hex = (c) => c.repeat(64);
const AGENT = hex("a");
const ORIGINAL = hex("2");
const msg = (id, createdAt, body, extra = {}) => ({
  id,
  createdAt,
  body,
  author: "agent",
  time: "",
  depth: 0,
  pubkey: AGENT,
  signerPubkey: AGENT,
  parentId: null,
  rootId: null,
  tags: [],
  ...extra,
});
const part = (id, createdAt, i, n) =>
  msg(id, createdAt, `part ${i}`, {
    parentId: ORIGINAL,
    rootId: ORIGINAL,
    tags: [
      ["e", ORIGINAL, "", "reply"],
      ["buzz-split", "v1", ORIGINAL, `${i}`, `${n}`],
    ],
  });

async function render(element) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  return {
    host,
    async cleanup() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test("main row renders the group after part 1 and before the summary, in index order", async () => {
  leafProps.length = 0;
  const reply = msg(hex("7"), 40, "real reply", {
    parentId: ORIGINAL,
    rootId: ORIGINAL,
    pubkey: hex("b"),
    signerPubkey: hex("b"),
    tags: [["e", ORIGINAL, "", "reply"]],
  });
  // Parts arrive out of timestamp order: part 3 is older than part 2.
  const [entry] = buildMainTimelineEntries([
    msg(ORIGINAL, 10, "part 1"),
    part(hex("3"), 20, 3, 3),
    part(hex("4"), 30, 2, 3),
    reply,
  ]);
  const replied = [];
  const view = await render(
    React.createElement(MessageRowItem, {
      entry,
      currentPubkey: hex("c"),
      isUnread: true,
      onOpenThread: () => {},
      onReply: (message) => replied.push(message.id),
      footer: null,
      videoReviewContext: undefined,
    }),
  );
  try {
    const order = [...view.host.querySelectorAll("article, button")].map(
      (node) =>
        node.tagName === "ARTICLE" ? node.dataset.messageId : node.textContent,
    );
    // DOM order == Tab and screen-reader order: 1, 2, 3, then the summary.
    assert.deepEqual(order, [
      ORIGINAL,
      "Reply to part 1",
      hex("4"),
      "Reply to part 2",
      hex("3"),
      "Reply to part 3",
      "1 reply",
    ]);
    const parts = [...view.host.querySelectorAll("[data-testid=split-part]")];
    assert.deepEqual(
      parts.map((node) => node.dataset.splitIndex),
      ["2", "3"],
    );
    // Complete group: the position label exists only for screen readers.
    const labels = [
      ...view.host.querySelectorAll("[data-testid=split-part-label]"),
    ];
    assert.deepEqual(
      labels.map((node) => [node.textContent, node.className]),
      [
        ["part 2 of 3", "sr-only"],
        ["part 3 of 3", "sr-only"],
      ],
    );
    // Parts are continuation rows with no unread state of their own.
    const partRows = [...view.host.querySelectorAll("article")].slice(1);
    assert.deepEqual(
      partRows.map((node) => [node.dataset.continuation, node.dataset.unread]),
      [
        ["true", "undefined"],
        ["true", "undefined"],
      ],
    );
    // Pointer and keyboard both reach the part's own actions.
    const replyToPart2 = [...view.host.querySelectorAll("button")].find(
      (b) => b.textContent === "Reply to part 2",
    );
    await act(async () => replyToPart2.click());
    replyToPart2.focus();
    assert.equal(document.activeElement, replyToPart2);
    assert.deepEqual(replied, [hex("4")]);
  } finally {
    await view.cleanup();
  }
});

test("a gap shows a muted visible 'part i of N' label", async () => {
  const [entry] = buildMainTimelineEntries([
    msg(ORIGINAL, 10, "part 1"),
    part(hex("5"), 20, 4, 4),
    part(hex("4"), 30, 2, 4),
  ]);
  const view = await render(
    React.createElement(SplitPartRows, {
      parts: entry.splitParts,
      currentPubkey: hex("c"),
    }),
  );
  try {
    const labels = [
      ...view.host.querySelectorAll("[data-testid=split-part-label]"),
    ];
    assert.deepEqual(
      labels.map((node) => node.textContent),
      ["part 2 of 4", "part 4 of 4"],
    );
    assert.ok(labels.every((node) => node.className.includes("text-muted")));
  } finally {
    await view.cleanup();
  }
});

test("part actions are gated per part by the same manage rule", async () => {
  const [entry] = buildMainTimelineEntries([
    msg(ORIGINAL, 10, "part 1"),
    part(hex("4"), 30, 2, 2),
  ]);
  const asOther = await render(
    React.createElement(SplitPartRows, {
      parts: entry.splitParts,
      currentPubkey: hex("c"),
      onDelete: () => {},
    }),
  );
  try {
    assert.equal(asOther.host.textContent.includes("Delete"), false);
  } finally {
    await asOther.cleanup();
  }
  const asAuthor = await render(
    React.createElement(SplitPartRows, {
      parts: entry.splitParts,
      currentPubkey: AGENT,
      onDelete: () => {},
    }),
  );
  try {
    assert.equal(asAuthor.host.textContent.includes("Delete"), true);
  } finally {
    await asAuthor.cleanup();
  }
});

test("no group renders nothing", async () => {
  const view = await render(
    React.createElement(SplitPartRows, { parts: undefined }),
  );
  try {
    assert.equal(view.host.innerHTML, "");
  } finally {
    await view.cleanup();
  }
});

test("with an inline thread the row leaves the group to the thread (no duplicates)", async () => {
  const [entry] = buildMainTimelineEntries([
    msg(ORIGINAL, 10, "part 1"),
    part(hex("4"), 30, 2, 2),
  ]);
  assert.equal(entry.splitParts.length, 1);
  const view = await render(
    React.createElement(MessageRowItem, {
      entry,
      onOpenThread: () => {},
      renderThreadSummary: () =>
        React.createElement("div", { "data-testid": "inline-owner" }),
      footer: null,
      videoReviewContext: undefined,
    }),
  );
  try {
    assert.equal(
      view.host.querySelectorAll("[data-testid=split-part]").length,
      0,
    );
    assert.equal(
      view.host.querySelectorAll("[data-testid=inline-owner]").length,
      1,
    );
  } finally {
    await view.cleanup();
  }
});
