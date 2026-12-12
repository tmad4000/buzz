import assert from "node:assert/strict";
import test from "node:test";

import { isKeyboardFocus, revealDelta } from "./focusReveal.ts";

const visible = { top: 72, bottom: 468 };

test("a control already clear of the header and composer does not move", () => {
  assert.equal(revealDelta({ top: 200, bottom: 232 }, visible), 0);
  assert.equal(revealDelta({ top: 72, bottom: 468 }, visible), 0);
});

test("a control under the composer scrolls just far enough to clear it", () => {
  assert.equal(revealDelta({ top: 593, bottom: 625 }, visible), 157);
  assert.equal(revealDelta({ top: 450, bottom: 482 }, visible), 14);
});

test("a control under the header chrome scrolls back just far enough", () => {
  assert.equal(revealDelta({ top: 40, bottom: 72 }, visible), -32);
  assert.equal(revealDelta({ top: 60, bottom: 92 }, visible), -12);
});

test("a control taller than the visible span aligns its top edge", () => {
  assert.equal(revealDelta({ top: 100, bottom: 600 }, visible), 28);
});

test("keyboard focus detection falls back when :focus-visible is unsupported", () => {
  assert.equal(isKeyboardFocus({ matches: () => true }), true);
  assert.equal(
    isKeyboardFocus({
      matches: () => {
        throw new SyntaxError("unsupported selector");
      },
    }),
    false,
  );
});
