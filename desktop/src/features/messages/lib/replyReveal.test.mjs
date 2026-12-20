import assert from "node:assert/strict";
import test from "node:test";

import { isRevealed, replyRevealMargins } from "./replyReveal.ts";

const snapport = { top: 72, bottom: 712 };

test("the bottom margin is the dock's coverage, so the composer clears it", () => {
  const margins = replyRevealMargins(
    { top: 600, bottom: 660 },
    null,
    snapport,
    244,
  );
  assert.deepEqual(margins, { top: 0, bottom: 244 });
  // 660 + 244 > 712: under the dock until revealed.
  assert.equal(isRevealed({ top: 600, bottom: 660 }, margins, snapport), false);
  assert.equal(isRevealed({ top: 300, bottom: 360 }, margins, snapport), true);
});

test("the top margin reaches up to a replied-to message above the composer", () => {
  const margins = replyRevealMargins(
    { top: 600, bottom: 660 },
    { top: 420, bottom: 470 },
    snapport,
    244,
  );
  assert.deepEqual(margins, { top: 180, bottom: 244 });
});

test("the composer always fits: a far target only gets the room that is left", () => {
  const margins = replyRevealMargins(
    { top: 900, bottom: 960 },
    { top: 100, bottom: 150 },
    snapport,
    244,
  );
  // 712 - 72 - 244 - 60 = 336 of room above the composer.
  assert.deepEqual(margins, { top: 336, bottom: 244 });
});

test("a target below the composer, or none, adds no top margin", () => {
  assert.equal(
    replyRevealMargins(
      { top: 300, bottom: 360 },
      { top: 400, bottom: 450 },
      snapport,
      0,
    ).top,
    0,
  );
  assert.equal(
    replyRevealMargins({ top: 300, bottom: 360 }, null, snapport, 0).top,
    0,
  );
});

test("already visible composer and target need no scroll", () => {
  const input = { top: 380, bottom: 440 };
  const margins = replyRevealMargins(
    input,
    { top: 200, bottom: 250 },
    snapport,
    244,
  );
  assert.equal(isRevealed(input, margins, snapport), true);
});
