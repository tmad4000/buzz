import assert from "node:assert/strict";
import test from "node:test";
import { advanceSeenFrontier } from "./seenFrontier.ts";

const messages = [10, 20, 30, 40].map((createdAt) => ({
  id: `m${createdAt}`,
  createdAt,
}));
const advance = (seen, position = 10, rows = messages, reaches = true) =>
  advanceSeenFrontier(rows, position, new Set(seen), reaches);

test("moves exactly as far as messages were displayed", () => {
  assert.equal(advance([]), null);
  assert.equal(advance(["m20"]), 20);
  assert.equal(advance(["m20", "m30"]), 30);
});

test("jumping to the newest message never crosses unread ones in between", () => {
  assert.equal(advance(["m40"]), null);
  assert.equal(advance(["m20", "m40"]), 20);
  assert.equal(advance(["m20", "m30", "m40"]), 40);
});

test("an undisplayed message sharing a second blocks that second", () => {
  const tied = [...messages, { id: "tied", createdAt: 30 }];
  assert.equal(advance(["m20", "m30"], 10, tied), 20);
  assert.equal(advance(["m30"], 20, tied), null);
  assert.equal(advance(["m20", "m30", "tied"], 10, tied), 30);
});

test("a backlog longer than loaded history cannot be crossed", () => {
  assert.equal(advance(["m20", "m30", "m40"], 5, messages, false), null);
});

test("a channel without a position starts from its first message", () => {
  assert.equal(advance(["m10"], null), 10);
  assert.equal(advance(["m20"], null), null);
});
