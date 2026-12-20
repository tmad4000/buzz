import assert from "node:assert/strict";
import test from "node:test";
import { isLayoutCompensation } from "./virtualizedReadingAnchor.ts";

// Bead buzz-lanes-uqe (hover-anchor extension). In a layout-change frame,
// only genuine compensation keeps g1d from adopting a scroll. Judged by the
// held row's screen drift (+ = moved down) against the scroll delta: a
// scroll that carries the row with it (opposite sign, more than half the
// scroll and more than 4 px) is external; anything else is compensation.

test("genuine compensation keeps the held row in place", () => {
  // An image above loads: content +180, virtua shifts +180: the row stays.
  assert.equal(isLayoutCompensation(180, 0), true);
  // virtua under-compensates: growth 50, shift 40: the row ends 10 px lower.
  assert.equal(isLayoutCompensation(40, 10), true);
  // virtua over-compensates: growth 40, shift 50: the row ends 10 px higher.
  assert.equal(isLayoutCompensation(50, -10), true);
  // A row above collapses: content -120, shift -120.
  assert.equal(isLayoutCompensation(-120, 0), true);
  // A smooth layout step above the viewport.
  assert.equal(isLayoutCompensation(6, 1), true);
});

test("review M1: mixed growth above and shrink below stays compensation", () => {
  // Above +60, below -40 (total +20); virtua shifts +50; the row ends 10 px
  // lower. The content total would have misled; the held row does not.
  assert.equal(isLayoutCompensation(50, 10), true);
  // Mixed the other way: above -30, below +80; virtua shifts -30.
  assert.equal(isLayoutCompensation(-30, 0), true);
});

test("zero scroll delta is never an external scroll", () => {
  // A layout shift without any scroll movement is for the restore to fix.
  assert.equal(isLayoutCompensation(0, 0), true);
  assert.equal(isLayoutCompensation(0, 25), true);
  assert.equal(isLayoutCompensation(0, -25), true);
});

test("the boundary: more than half the scroll and more than 4 px", () => {
  // A 40 px scroll: the row must move more than 20 px the other way.
  assert.equal(isLayoutCompensation(40, -20), true);
  assert.equal(isLayoutCompensation(40, -21), false);
  // A tiny scroll: the 4 px floor applies.
  assert.equal(isLayoutCompensation(6, -4), true);
  assert.equal(isLayoutCompensation(6, -5), false);
});

test("a scroll that carries the held row with it is external", () => {
  // Lane d121c: Playwright scrolled up 292 px; the row moved down 292 px.
  assert.equal(isLayoutCompensation(-292, 292), false);
  // The same while rows above measured 40 px taller (virtua shifted for
  // them inside the same frame): still carried by the scroll.
  assert.equal(isLayoutCompensation(-252, 292), false);
  // Scrolling down to a control: the row moves up.
  assert.equal(isLayoutCompensation(250, -250), false);
});
