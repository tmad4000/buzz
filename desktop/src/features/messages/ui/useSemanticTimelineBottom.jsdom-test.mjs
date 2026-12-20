import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useSemanticTimelineBottom } from "./useSemanticTimelineBottom.ts";

// Lane d121x (autoexpand-threads :77 r2): after the reader wheeled up into
// history, the agent answer arrived (held behind the pill), and the reader
// wheeled back to the bottom: 0/8 released it (the pill path was 8/8). The
// latch that swallows the tail freeze's own at-bottom report (#1698) was
// still armed, because that freeze shortened nothing, and it swallowed the
// reader's return instead.

function Harness({ apiRef }) {
  const [atBottom, setAtBottom] = React.useState(true);
  const handle = useSemanticTimelineBottom({
    channelId: "general",
    isSemanticallyAtBottom: atBottom,
    setIsSemanticallyAtBottom: setAtBottom,
    onVirtualizerAtBottomStateChange: () => {},
  });
  apiRef.current = { atBottom, handle };
  return null;
}

async function mount() {
  const saved = {
    raf: window.requestAnimationFrame,
    caf: window.cancelAnimationFrame,
  };
  const frames = new Map();
  let nextId = 1;
  window.requestAnimationFrame = (callback) => {
    const id = nextId++;
    frames.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id) => frames.delete(id);
  const apiRef = { current: null };
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(React.createElement(Harness, { apiRef }));
  });
  // One animation frame: the callbacks queued before it, then React's work.
  const frame = async () => {
    const due = [...frames.entries()];
    frames.clear();
    await act(async () => {
      for (const [, callback] of due) callback(performance.now());
    });
  };
  const report = async (atBottom) => {
    await act(async () => apiRef.current.handle(atBottom));
  };
  const cleanup = async () => {
    await act(async () => root.unmount());
    window.requestAnimationFrame = saved.raf;
    window.cancelAnimationFrame = saved.caf;
  };
  return { apiRef, cleanup, frame, pending: () => frames.size, report };
}

test("the reader's own return to the bottom releases the frozen tail", async () => {
  const { apiRef, cleanup, frame, report } = await mount();
  try {
    await report(true); // the channel reached its bottom once
    await report(false); // the reader wheels up
    await frame();
    assert.equal(apiRef.current.atBottom, false, "tail frozen");
    // The freeze shortened nothing, so no synthetic report follows.
    await frame();
    await frame();
    await frame();
    await report(true); // the reader wheels back down to the bottom
    await frame();
    assert.equal(apiRef.current.atBottom, true, "arrivals released");
  } finally {
    await cleanup();
  }
});

test("#1698: the freeze's own at-bottom report is still swallowed", async () => {
  const { apiRef, cleanup, frame, report } = await mount();
  try {
    await report(true);
    await report(false);
    await frame(); // the frozen (shorter) tail commits
    // Its offset now reads as the bottom: reported in the next frame's
    // scroll steps, before that frame's animation callbacks.
    await report(true);
    await frame();
    await frame();
    await frame();
    assert.equal(apiRef.current.atBottom, false, "no release, no oscillation");
  } finally {
    await cleanup();
  }
});

test("#1698: a freeze report one frame late is still swallowed", async () => {
  const { apiRef, cleanup, frame, report } = await mount();
  try {
    await report(true);
    await report(false);
    await frame();
    await frame();
    await report(true);
    await frame();
    await frame();
    assert.equal(apiRef.current.atBottom, false);
  } finally {
    await cleanup();
  }
});

// Review REVIEW-121D-LATCH-SONNET (1): a return and a leave in the same frame
// re-arm the latch while the frozen state never changes.
test("a return and a re-leave in one frame still let the latch lapse", async () => {
  const { apiRef, cleanup, frame, report } = await mount();
  try {
    await report(true);
    await report(false);
    await frame();
    await frame();
    await frame();
    await frame();
    // Back at the bottom, and away again before the release applies.
    await report(true);
    await report(false);
    await frame();
    assert.equal(apiRef.current.atBottom, false, "still frozen");
    await frame();
    await frame();
    await frame();
    await report(true); // the reader's next return
    await frame();
    assert.equal(apiRef.current.atBottom, true, "arrivals released");
  } finally {
    await cleanup();
  }
});

// Review (2): a second leave re-arms the latch, which still swallows that
// freeze's own report and lapses again for the reader's return.
test("a second leave and return re-arms and re-lapses the latch", async () => {
  const { apiRef, cleanup, frame, report } = await mount();
  try {
    await report(true);
    for (let cycle = 0; cycle < 2; cycle++) {
      await report(false);
      await frame();
      assert.equal(apiRef.current.atBottom, false, `cycle ${cycle}: frozen`);
      await report(true); // this freeze's own report (arrivals were held)
      await frame();
      assert.equal(apiRef.current.atBottom, false, `cycle ${cycle}: held`);
      await report(false); // the reader reads on in history
      await frame();
      await frame();
      await frame();
      await report(true); // and comes back
      await frame();
      assert.equal(apiRef.current.atBottom, true, `cycle ${cycle}: released`);
    }
  } finally {
    await cleanup();
  }
});

test("unmounting cancels a pending lapse and release", async () => {
  const { cleanup, frame, pending, report } = await mount();
  await report(true);
  await report(false);
  await frame(); // frozen; the lapse is scheduled
  assert.ok(pending() > 0, "a lapse frame is pending");
  await cleanup();
  assert.equal(pending(), 0, "nothing left to run after unmount");
});
