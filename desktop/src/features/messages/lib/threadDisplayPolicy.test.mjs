import assert from "node:assert/strict";
import { test } from "node:test";
import {
  initialBranchChoice,
  isShortThreadReply,
  isSmartThreadCandidate,
  smartThreadDecision,
  threadDisplayKey,
  loadThreadDisplayPolicy,
} from "./threadDisplayPolicy.ts";
const msg = (id, body, parentId = null, extra = {}) => ({
  id,
  body,
  parentId,
  createdAt: 1,
  author: "Alex",
  depth: 0,
  time: "now",
  ...extra,
});
const root = msg("root", "Which build?", null, { pubkey: "me" });
test("historical read Q&A and authoritative agent reply to imperative need no unread/age signal", () => {
  assert.deepEqual(
    smartThreadDecision(root, [msg("a", "Build 7.", "root")], 1, "me", 1e9),
    { kind: "answer", answerId: "a" },
  );
  assert.deepEqual(
    smartThreadDecision(
      { ...root, body: "Check CI" },
      [msg("a", "Passed.", "root", { isAgent: true })],
      1,
      "me",
      1e9,
    ),
    { kind: "answer", answerId: "a", agent: true },
  );
  assert.equal(
    smartThreadDecision(
      { ...root, body: "Check CI" },
      [msg("a", "Passed.", "root", { author: "Agent" })],
      1,
      "me",
      1e9,
    ),
    null,
  );
});
test("pending, long and unknown-count answers do not auto-open", () => {
  for (const reply of [
    msg("a", "Working", "root", { pending: true }),
    msg("a", "x".repeat(601), "root"),
  ])
    assert.equal(smartThreadDecision(root, [reply], 1), null);
  assert.equal(
    smartThreadDecision(root, [msg("a", "Answer", "root")], null),
    null,
  );
  assert.deepEqual(smartThreadDecision(root, [msg("a", "Answer", "root")], 1), {
    kind: "answer",
    answerId: "a",
  });
});
test("compact recent roots require complete and collectively bounded bodies", () => {
  const r = { ...root, body: "Planning" };
  const a = msg("a", "Good", "root");
  assert.deepEqual(smartThreadDecision(r, [a], 1, undefined, 2), {
    kind: "compact",
  });
  assert.equal(smartThreadDecision(r, [a], 2, undefined, 2), null);
  assert.equal(smartThreadDecision(r, [a], 1, undefined, 90000), null);
  assert.equal(
    smartThreadDecision(
      r,
      [
        msg("a", "x".repeat(600), "root"),
        msg("b", "x".repeat(600), "root"),
        msg("c", "x", "root"),
      ],
      3,
      undefined,
      2,
    ),
    null,
  );
});
test("legacy true/false beat all policies; Smart unknown branches do not mutate saved state", () => {
  const saved = new Map([
    ["closed", false],
    ["open", true],
  ]);
  for (const mode of ["collapsed", "smart", "expanded"]) {
    assert.equal(initialBranchChoice(saved, "closed", mode, 1, true), false);
    assert.equal(initialBranchChoice(saved, "open", mode, 100, false), true);
  }
  assert.equal(initialBranchChoice(saved, "new", "smart", 4, false), true);
  assert.equal(initialBranchChoice(saved, "new", "smart", 5, false), false);
  assert.equal(initialBranchChoice(saved, "new", "smart", 100, true), true);
  assert.equal(initialBranchChoice(saved, "new", "collapsed", 1, true), false);
  assert.equal(saved.size, 2);
});
test("short bodies count code points/authored lines and reject attachments/code", () => {
  assert.equal(isShortThreadReply(msg("a", "😀".repeat(600))), true);
  assert.equal(
    isShortThreadReply(msg("a", "ordinary letters n r u 2 8 9 ".repeat(4))),
    true,
  );
  assert.equal(isShortThreadReply(msg("a", "line\r".repeat(8))), false);
  assert.equal(isShortThreadReply(msg("a", "line\u2028".repeat(8))), false);
  for (const body of [
    "😀".repeat(601),
    "line\n".repeat(8),
    "```js\nx\n```",
    "![image](url)",
  ])
    assert.equal(isShortThreadReply(msg("a", body)), false);
  assert.equal(
    isShortThreadReply(msg("a", "text", null, { tags: [["imeta", "url x"]] })),
    false,
  );
});
test("personal preference scope and validation default safely to Smart/Smart", () => {
  const key = threadDisplayKey("c", "me");
  assert.notEqual(key, threadDisplayKey("c", "other"));
  assert.notEqual(key, threadDisplayKey("other", "me"));
  const previous = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: () => '{"channels":"expanded","replies":"invalid"}',
    },
  };
  try {
    assert.deepEqual(loadThreadDisplayPolicy(key), {
      channels: "expanded",
      replies: "smart",
    });
    globalThis.window.localStorage.getItem = () => {
      throw Error("unavailable");
    };
    assert.deepEqual(loadThreadDisplayPolicy(key), {
      channels: "smart",
      replies: "smart",
    });
  } finally {
    globalThis.window = previous;
  }
});

// Bead buzz-lanes-j6z (root 2026-12-18; Jacob: long or code-heavy AI replies
// stayed collapsed): a finished agent reply is an answer at any length, and a
// thread whose newest reply is a finished agent reply qualifies.
const command = { ...root, body: "Check the CI result" };
const fence = `\`\`\`ts\n${"const x = 1;\n".repeat(30)}\`\`\``;
test("j6z: a finished agent reply answers at any length, code included", () => {
  for (const body of ["x".repeat(2000), `Done.\n\n${fence}`, "a\n".repeat(40)])
    assert.deepEqual(
      smartThreadDecision(
        command,
        [msg("a", body, "root", { isAgent: true })],
        1,
        "me",
        1e9,
      ),
      { kind: "answer", answerId: "a", agent: true },
    );
  // The same long body from a person is still not an answer.
  assert.equal(
    smartThreadDecision(root, [msg("a", "x".repeat(2000), "root")], 1, "me"),
    null,
  );
});
test("j6z: an unfinished or empty agent reply is not an answer", () => {
  for (const extra of [{ pending: true }, { kind: 7 }])
    assert.equal(
      smartThreadDecision(
        command,
        [msg("a", "Done.", "root", { isAgent: true, ...extra })],
        1,
        "me",
        1e9,
      ),
      null,
    );
  assert.equal(
    smartThreadDecision(
      command,
      [msg("a", "  ", "root", { isAgent: true })],
      1,
      "me",
      1e9,
    ),
    null,
  );
});
test("j6z: a thread whose newest reply is from an agent opens on it, at any size", () => {
  const replies = [1, 2, 3, 4, 5].map((n) =>
    msg(`h${n}`, `point ${n}`, "root", { createdAt: n }),
  );
  const agent = msg("z", `Summary.\n\n${fence}`, "h5", {
    isAgent: true,
    createdAt: 9,
  });
  assert.deepEqual(
    smartThreadDecision(root, [...replies, agent], 6, "other", 1e9),
    { kind: "answer", answerId: "z", agent: true },
  );
  // Only the newest page loaded: the summary confirms it is the newest.
  assert.deepEqual(
    smartThreadDecision(
      { ...root },
      [
        msg("h5", "point 5", "root", { createdAt: 5 }),
        { ...agent, parentId: "h5" },
      ],
      6,
      "other",
      1e9,
      9,
    ),
    { kind: "answer", answerId: "z", agent: true },
  );
  // A newer reply exists than the ones loaded: unknown, do not open.
  assert.equal(
    smartThreadDecision(
      root,
      [msg("h5", "point 5", "root", { createdAt: 5 }), agent],
      6,
      "other",
      1e9,
      12,
    ),
    null,
  );
  // A person replied after the agent: not this rule.
  assert.equal(
    smartThreadDecision(
      root,
      [...replies, agent, msg("p", "thanks", "z", { createdAt: 10 })],
      7,
      "other",
      1e9,
    ),
    null,
  );
});

// Review REVIEW-122-J6Z-SONNET F6: thread-data loads on opening a busy channel.
// Each Smart candidate root that mounts costs one get_thread_replies page.
// 12.1 loaded 1-4-reply roots; j6z adds roots of 5-20 replies whose newest
// replier is an agent (one page, so the load is decisive), and no others.
test("j6z: Smart loads only one-page threads whose newest replier is an agent beyond 12.1", () => {
  const person = { isAgent: undefined };
  const agentP = { isAgent: true };
  const roots = [
    ...Array.from({ length: 30 }, (_, i) => ({
      replyCount: 1 + (i % 4),
      participants: [i % 2 ? agentP : person],
    })),
    ...Array.from({ length: 15 }, () => ({
      replyCount: 9,
      participants: [agentP, person],
    })),
    ...Array.from({ length: 10 }, () => ({
      replyCount: 12,
      participants: [person, agentP],
    })),
    ...Array.from({ length: 5 }, () => ({
      replyCount: 48,
      participants: [person, agentP],
    })),
    ...Array.from({ length: 20 }, () => ({ replyCount: 0, participants: [] })),
  ];
  const v121 = roots.filter((s) => s.replyCount >= 1 && s.replyCount <= 4);
  const j6z = roots.filter(isSmartThreadCandidate);
  assert.equal(v121.length, 30);
  assert.equal(
    j6z.length,
    40,
    "+10: the 5-20-reply threads an agent answered last",
  );
  assert.ok(
    v121.every((s) => isSmartThreadCandidate(s)),
    "a superset of 12.1",
  );
  assert.equal(
    isSmartThreadCandidate({ replyCount: 21, participants: [agentP] }),
    false,
    "over one page: not fetched for the hint",
  );
});
