import assert from "node:assert/strict";
import test from "node:test";

import {
  branchRepliesLabel,
  hiddenReplies,
  hiddenRepliesLabel,
  inlineReplyTotal,
  loadingRepliesLabel,
  showAllRepliesLabel,
} from "./inlineReplyCount.ts";
import { loadExpandAll, saveExpandAll } from "./inlineExpandAll.ts";

test("the relay/root summary total labels hidden replies before the thread is fetched", () => {
  // 55 replies on the relay, first page of 20 loaded, 8 shown.
  const total = inlineReplyTotal(55, 20, true);
  assert.deepEqual(total, { count: 55, exact: true });
  const hidden = hiddenReplies(total, 8, true);
  assert.equal(hiddenRepliesLabel(hidden), "47 more replies");
  assert.equal(showAllRepliesLabel(total), "Show all 55 replies");
});

test("a total from loaded replies alone is a lower bound while pages remain", () => {
  // No usable summary: 20 loaded, 8 shown, another page exists.
  const total = inlineReplyTotal(0, 20, true);
  assert.deepEqual(total, { count: 20, exact: false });
  assert.equal(showAllRepliesLabel(total), "Show all 20+ replies");
  assert.equal(
    hiddenRepliesLabel(hiddenReplies(total, 0, true)),
    "20+ more replies",
  );
  assert.equal(
    hiddenRepliesLabel(hiddenReplies(total, 8, true)),
    "12+ more replies",
  );
  // A stale summary below what's loaded is not trusted either.
  assert.deepEqual(inlineReplyTotal(5, 20, true), { count: 20, exact: false });
  // Nothing loaded yet with a page pending is still "1+", never "0+".
  assert.deepEqual(inlineReplyTotal(0, 0, true), { count: 1, exact: false });
  // Once the last page is in, the loaded count is exact.
  assert.deepEqual(inlineReplyTotal(5, 20, false), { count: 20, exact: true });
});

test("the label never drops to a bare or zero count while a page remains", () => {
  const total = inlineReplyTotal(8, 8, true);
  const hidden = hiddenReplies(total, 8, true);
  assert.deepEqual(hidden, { count: 1, exact: false });
  assert.equal(hiddenRepliesLabel(hidden), "1+ more replies");
  for (const label of [hiddenRepliesLabel(hidden), showAllRepliesLabel(total)])
    assert.match(label, /\d/);
});

test("the count follows the relay summary down on delete", () => {
  const before = inlineReplyTotal(12, 8, true);
  const after = inlineReplyTotal(11, 8, true);
  assert.equal(
    hiddenRepliesLabel(hiddenReplies(before, 8, true)),
    "4 more replies",
  );
  assert.equal(
    hiddenRepliesLabel(hiddenReplies(after, 8, true)),
    "3 more replies",
  );
  assert.equal(showAllRepliesLabel(after), "Show all 11 replies");
  const one = inlineReplyTotal(9, 8, false);
  assert.equal(
    hiddenRepliesLabel(hiddenReplies(one, 8, false)),
    "1 more reply",
  );
  assert.equal(
    showAllRepliesLabel(inlineReplyTotal(1, 0, false)),
    "Show all 1 reply",
  );
});

test("progress and nested branch labels carry counts", () => {
  assert.equal(
    loadingRepliesLabel(140, inlineReplyTotal(312, 140, true)),
    "Loading 140 of 312…",
  );
  assert.equal(
    loadingRepliesLabel(140, inlineReplyTotal(0, 140, true)),
    "Loading 140 of 140+…",
  );
  assert.equal(branchRepliesLabel(3, true), "3 replies");
  assert.equal(branchRepliesLabel(1, true), "1 reply");
  assert.equal(branchRepliesLabel(3, false), "3+ replies");
});

test("expand-all is remembered per thread for the session", () => {
  assert.equal(loadExpandAll("a"), false);
  saveExpandAll("a", true);
  assert.equal(loadExpandAll("a"), true);
  assert.equal(loadExpandAll("b"), false);
  saveExpandAll("a", false);
  assert.equal(loadExpandAll("a"), false);
});
