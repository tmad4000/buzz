import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useDeliberateRows } from "./useFlatThreadPanel.ts";
import { useVisibleThreadReplies } from "./useVisibleThreadReplies.ts";

const direct = { id: "direct", createdAt: 1 };
const hidden = { id: "hidden", createdAt: 1 };
const rows = [direct, hidden];
const nested = [{ message: direct, summary: null }];

async function mounted({ flat, mode }, run) {
  document.hasFocus = () => true;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  const previous = globalThis.IntersectionObserver;
  const observers = [];
  globalThis.IntersectionObserver = class {
    nodes = [];
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe(node) {
      this.nodes.push(node);
    }
    unobserve() {}
    disconnect() {}
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const calls = [];
  const reveal = (messages) => calls.push(...messages.map(({ id }) => id));
  function Harness() {
    const ref = React.useRef(null);
    const deliberate = useDeliberateRows(flat, mode, nested, rows);
    useVisibleThreadReplies(ref, deliberate, reveal, "root", "scope", {
      mode,
      revealedAt: 10,
      painted: rows,
    });
    return React.createElement(
      "section",
      { ref },
      rows.map(({ id }) =>
        React.createElement(
          "article",
          { key: id, "data-testid": "message-row", "data-message-id": id },
          React.createElement("div", { "data-testid": "message-body" }, id),
        ),
      ),
    );
  }
  try {
    await act(() => root.render(React.createElement(Harness)));
    await run({
      calls,
      observed: () =>
        observers.flatMap(({ nodes }) =>
          nodes.map((node) => node.textContent),
        ),
      show: () => {
        const observer = observers.at(-1);
        for (const node of observer.nodes) node.getClientRects = () => [{}];
        observer.callback(
          observer.nodes.map((target) => ({ target, isIntersecting: true })),
        );
      },
      row: (id) => container.querySelector(`[data-message-id="${id}"]`),
    });
  } finally {
    await act(() => root.unmount());
    container.remove();
    globalThis.IntersectionObserver = previous;
  }
}

test("opening a flat thread covers only rows the nested view would show", () =>
  mounted({ flat: true, mode: "explicit" }, async (view) => {
    view.show();
    assert.deepEqual(view.calls, ["direct"]);
  }));

test("a click on any flat row is still a deliberate read", () =>
  mounted({ flat: true, mode: "explicit" }, async (view) => {
    await act(() => view.row("hidden").click());
    assert.deepEqual(view.calls, ["hidden"]);
  }));

test("Shift+U on any flat row is still a deliberate read", () =>
  mounted({ flat: true, mode: "explicit" }, async (view) => {
    await act(() =>
      view.row("hidden").dispatchEvent(
        new window.KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          key: "U",
          shiftKey: true,
        }),
      ),
    );
    assert.deepEqual(view.calls, ["hidden"]);
  }));

test("seen-based reading and nested threads keep every row", async () => {
  await mounted({ flat: true, mode: "after-seen" }, async (view) => {
    assert.deepEqual([...new Set(view.observed())], ["direct", "hidden"]);
  });
  await mounted({ flat: false, mode: "explicit" }, async (view) => {
    view.show();
    assert.deepEqual(view.calls, ["direct", "hidden"]);
  });
});
