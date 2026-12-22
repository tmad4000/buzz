import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import {
  InlineAutoExpansionProvider,
  useInlineAutoExpansion,
} from "./InlineAutoExpansion.tsx";
test("quick answers bypass the three compact-root budget; grants are ranked and survive root eviction", async () => {
  localStorage.clear();
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  let current;
  function Consumer({ candidates }) {
    const view = useInlineAutoExpansion();
    current = view;
    React.useLayoutEffect(() => {
      for (const candidate of candidates) view.register(candidate);
    }, [candidates, view.register]);
    return null;
  }
  const compact = [1, 4, 2, 3].map((lastAt, i) => ({
    id: `c${i}`,
    kind: "compact",
    ready: false,
    lastAt,
  }));
  const answers = [0, 1, 2, 3].map((i) => ({
    id: `q${i}`,
    kind: "answer",
    ready: true,
    lastAt: 1,
  }));
  const render = async (candidates, scope = "one") =>
    act(() =>
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(
            InlineAutoExpansionProvider,
            { key: scope, scope, currentPubkey: "me" },
            React.createElement(Consumer, { candidates }),
          ),
        ),
      ),
    );
  try {
    await render([...compact, ...answers]);
    assert.equal(
      current.opened.size,
      4,
      "Q&A opens while other classifications are pending",
    );
    await render([...compact.map((c) => ({ ...c, ready: true })), ...answers]);
    assert.deepEqual(
      [...current.opened].filter((id) => id.startsWith("c")).sort(),
      ["c1", "c2", "c3"],
    );
    assert.equal(current.opened.size, 7);
    await act(() => current.remove("q0"));
    assert.ok(
      current.opened.has("q0"),
      "virtualizer eviction does not erase this visit's choice",
    );
    await render([
      { id: "later", kind: "compact", ready: true, lastAt: 100 },
      ...answers,
    ]);
    assert.equal(
      current.opened.has("later"),
      false,
      "no fourth compact automatic root",
    );
    await render([], "other-entry");
    assert.equal(current.opened.size, 0);
    assert.equal(current.policy.channels, "smart");
    assert.equal(current.policy.replies, "smart");
  } finally {
    await act(() => root.unmount());
    node.remove();
  }
});

// Bead buzz-lanes-j6z (review REVIEW-122-J6Z-SONNET F1-F3). Agent answers
// open at any length now; those already in the channel when the visit began
// share a cap of three, newest first once every root is classified. Agent
// answers that arrive during the visit, and short human Q&A (as in 12.1, see
// the test above), are not capped. A thread the reader collapsed frees its
// slot.
async function mountProvider() {
  localStorage.clear();
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const view = { current: null };
  function Consumer({ candidates }) {
    const value = useInlineAutoExpansion();
    view.current = value;
    React.useLayoutEffect(() => {
      for (const candidate of candidates) value.register(candidate);
    }, [candidates, value.register]);
    return null;
  }
  const render = async (candidates) =>
    act(() =>
      root.render(
        React.createElement(
          InlineAutoExpansionProvider,
          { scope: "busy", currentPubkey: "me" },
          React.createElement(Consumer, { candidates }),
        ),
      ),
    );
  const cleanup = async () => {
    await act(() => root.unmount());
    node.remove();
  };
  return { cleanup, render, view };
}
const agentAnswer = (id, lastAt, ready = true) => ({
  id,
  kind: "answer",
  agent: true,
  ready,
  lastAt,
  answerId: `${id}-reply`,
});

test("history agent answers: the newest three win, whatever order they become ready in", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    // The two oldest classify first; the three newest are still loading.
    await render([
      agentAnswer("a1", 1),
      agentAnswer("a2", 2),
      agentAnswer("a5", 5, false),
      agentAnswer("a4", 4, false),
      agentAnswer("a3", 3, false),
    ]);
    assert.equal(
      view.current.opened.size,
      0,
      "nothing granted before all classify",
    );
    await render([1, 2, 3, 4, 5].map((n) => agentAnswer(`a${n}`, n)));
    assert.deepEqual([...view.current.opened].sort(), ["a3", "a4", "a5"]);
    assert.deepEqual(
      [...view.current.answerTargets.keys()].sort(),
      ["a3", "a4", "a5"],
      "only opened answers retain a target",
    );
  } finally {
    await cleanup();
  }
});

test("an agent answer arriving during the visit opens even with the cap used", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render([1, 2, 3, 4].map((n) => agentAnswer(`a${n}`, n)));
    assert.equal(view.current.opened.size, 3);
    const now = Date.now() / 1000;
    await render([agentAnswer("live", now + 5)]);
    assert.ok(view.current.opened.has("live"), "the new agent reply opens");
    assert.equal(view.current.opened.has("a1"), false, "history stays capped");
  } finally {
    await cleanup();
  }
});

test("short human Q&A answers stay uncapped alongside capped agent history", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render([
      ...[1, 2, 3, 4].map((n) => agentAnswer(`a${n}`, n)),
      ...[1, 2, 3, 4, 5].map((n) => ({
        id: `q${n}`,
        kind: "answer",
        ready: true,
        lastAt: n,
      })),
    ]);
    assert.equal(
      [...view.current.opened].filter((id) => id.startsWith("q")).length,
      5,
    );
    assert.equal(
      [...view.current.opened].filter((id) => id.startsWith("a")).length,
      3,
    );
  } finally {
    await cleanup();
  }
});

// r2 re-check S1/S2: history grants are decided once; collapsing a granted
// thread, or one that stops being an answer, never opens another.
test("collapsing a granted history thread does not open another", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render([1, 2, 3, 4].map((n) => agentAnswer(`a${n}`, n)));
    assert.deepEqual([...view.current.opened].sort(), ["a2", "a3", "a4"]);
    // The reader collapses a4: its root re-registers with no automatic kind.
    await render([{ id: "a4", kind: null, ready: true, lastAt: 4 }]);
    // a2's thread stops being an answer (a person replied after the agent).
    await render([{ id: "a2", kind: null, ready: true, lastAt: 6 }]);
    assert.equal(view.current.opened.has("a1"), false, "no backfill");
    assert.equal(
      [...view.current.opened].filter((id) => id.startsWith("a")).length,
      3,
      "never more than three history agent answers opened",
    );
  } finally {
    await cleanup();
  }
});

test("a history root that mounts after the decision is not opened", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render([1, 2].map((n) => agentAnswer(`a${n}`, n)));
    assert.deepEqual([...view.current.opened].sort(), ["a1", "a2"]);
    // The reader scrolls up: an older history answer registers later.
    await render([agentAnswer("a0", 0)]);
    assert.equal(view.current.opened.has("a0"), false);
  } finally {
    await cleanup();
  }
});

// r2 re-check R1: a mounted root that is not a Smart candidate loads no
// thread data and never becomes ready; it must not block the decision.
test("an idle non-candidate root does not hold back history agent answers", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render([
      ...[1, 2, 3, 4].map((n) => agentAnswer(`a${n}`, n)),
      { id: "busy", kind: null, ready: false, idle: true, lastAt: 9 },
    ]);
    assert.deepEqual([...view.current.opened].sort(), ["a2", "a3", "a4"]);
  } finally {
    await cleanup();
  }
});

test("a root still loading its thread does hold back the decision", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render([
      ...[1, 2, 3].map((n) => agentAnswer(`a${n}`, n)),
      agentAnswer("a9", 9, false),
    ]);
    assert.equal(
      view.current.opened.size,
      0,
      "waits for the newest to classify",
    );
    await render([agentAnswer("a9", 9)]);
    assert.deepEqual([...view.current.opened].sort(), ["a2", "a3", "a9"]);
  } finally {
    await cleanup();
  }
});

// r3 re-check S4: plain roots (no replies) register idle and ready; they
// alone must not lock the decision in before a candidate registers.
test("idle plain roots alone do not decide; a later candidate still opens", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render(
      [1, 2, 3].map((n) => ({
        id: `p${n}`,
        kind: null,
        ready: true,
        idle: true,
        lastAt: n,
      })),
    );
    assert.equal(view.current.opened.size, 0);
    // A thread's summary arrives after the rows mounted: it becomes a
    // candidate, loads, and classifies as a history agent answer.
    await render([agentAnswer("a5", 5, false)]);
    await render([agentAnswer("a5", 5)]);
    assert.ok(view.current.opened.has("a5"), "the late candidate opens");
  } finally {
    await cleanup();
  }
});

// r2 re-check S3: lastAt is the agent's clock; up to two minutes before the
// visit start still counts as live.
test("a live answer stamped by a slow agent clock still opens with the cap used", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render([1, 2, 3, 4].map((n) => agentAnswer(`a${n}`, n)));
    const now = Date.now() / 1000;
    await render([
      agentAnswer("slow", now - 60),
      agentAnswer("old", now - 600),
    ]);
    assert.ok(view.current.opened.has("slow"), "60 s behind: live");
    assert.equal(view.current.opened.has("old"), false, "10 min old: history");
  } finally {
    await cleanup();
  }
});

test("Expanded mode is not an answer and is not capped", async () => {
  const { cleanup, render, view } = await mountProvider();
  try {
    await render(
      [1, 2, 3, 4].map((i) => ({
        id: `e${i}`,
        kind: "expanded",
        ready: true,
        lastAt: i,
      })),
    );
    assert.equal(view.current.opened.size, 4);
  } finally {
    await cleanup();
  }
});
