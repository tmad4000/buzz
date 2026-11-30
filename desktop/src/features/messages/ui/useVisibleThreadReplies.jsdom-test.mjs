import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useVisibleThreadReplies } from "./useVisibleThreadReplies.ts";
import { ConversationViewContext } from "@/features/conversations/ConversationViewContext";
test("read acknowledgements require exposed committed rows, deduplicate, and reject detached/stale scope callbacks", async () => {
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
    disconnect() {
      this.disconnected = true;
    }
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const calls = [];
  const messages = [
    { id: "visible", createdAt: 1 },
    { id: "hidden", createdAt: 1 },
    { id: "pending", createdAt: 1, pending: true },
  ];
  const reveal = (rows, rootId) => calls.push([rows.map((m) => m.id), rootId]);
  function Harness({ scope = "one", show = true }) {
    const ref = React.useRef(null);
    useVisibleThreadReplies(ref, messages, reveal, "root", scope, {
      mode: "explicit",
      revealedAt: 1,
    });
    return React.createElement(
      "section",
      { ref },
      show
        ? messages.map((m) =>
            React.createElement(
              "article",
              {
                key: m.id,
                "data-testid": "message-row",
                "data-message-id": m.id,
              },
              React.createElement(
                "div",
                { "data-testid": "message-body" },
                "body",
              ),
            ),
          )
        : null,
    );
  }
  try {
    await act(() => root.render(React.createElement(Harness, {})));
    const first = observers.at(-1);
    assert.equal(first.nodes.length, 2, "pending rows are not observed");
    for (const node of first.nodes) node.getClientRects = () => [{}];
    first.callback(
      first.nodes.map((target) => ({ target, isIntersecting: false })),
    );
    assert.equal(calls.length, 0, "mounted alone is not read");
    first.callback([{ target: first.nodes[0], isIntersecting: true }]);
    assert.deepEqual(calls, [[["visible"], "root"]]);
    first.callback([{ target: first.nodes[0], isIntersecting: true }]);
    assert.equal(calls.length, 1);
    await act(() => root.render(React.createElement(Harness, { show: false })));
    first.callback([{ target: first.nodes[1], isIntersecting: true }]);
    assert.equal(calls.length, 1, "removed descendants stay unread");
    await act(() =>
      root.render(React.createElement(Harness, { scope: "two" })),
    );
    first.callback([{ target: first.nodes[1], isIntersecting: true }]);
    assert.equal(calls.length, 1, "old scope callback is ignored");
    const next = observers.at(-1);
    for (const node of next.nodes) node.getClientRects = () => [{}];
    next.callback([{ target: next.nodes[0], isIntersecting: true }]);
    assert.equal(
      calls.length,
      2,
      "new identity scope has independent visibility",
    );
  } finally {
    await act(() => root.unmount());
    container.remove();
    globalThis.IntersectionObserver = previous;
  }
});

test("only intersecting reply bodies in the foreground are observed, with re-entry after focus", async () => {
  document.hasFocus = () => true;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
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
    disconnect() {}
  };
  const writes = [];
  const onReveal = (rows) => writes.push(rows.map((x) => x.id));
  const messages = [{ id: "reply", createdAt: 20 }];
  function Host({ focused, viewId = "test" }) {
    return React.createElement(
      ConversationViewContext.Provider,
      { value: { viewInstanceId: viewId, focused, visible: true } },
      React.createElement(Rows),
    );
  }
  function Rows() {
    const ref = React.useRef(null);
    useVisibleThreadReplies(ref, messages, onReveal, "root", "scope", {
      mode: "explicit",
      revealedAt: 20,
    });
    return React.createElement(
      "div",
      { ref },
      React.createElement(
        "div",
        { "data-testid": "message-row", "data-message-id": "reply" },
        React.createElement(
          "div",
          { "data-testid": "message-body" },
          "reply body",
        ),
      ),
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(React.createElement(Host, { focused: true })),
  );
  let observer = observers.at(-1);
  assert.equal(observer.nodes.length, 1);
  const body = observer.nodes[0];
  assert.equal(body.dataset.testid, "message-body");
  body.getClientRects = () => [{ width: 100, height: 40 }];
  await act(async () =>
    observer.callback([{ target: body, isIntersecting: false }]),
  );
  assert.equal(writes.length, 0);
  await act(async () =>
    root.render(React.createElement(Host, { focused: false })),
  );
  await act(async () =>
    observer.callback([{ target: body, isIntersecting: true }]),
  );
  assert.equal(writes.length, 0);
  await act(async () =>
    root.render(React.createElement(Host, { focused: true })),
  );
  observer = observers.at(-1);
  await act(async () =>
    observer.callback([{ target: body, isIntersecting: true }]),
  );
  assert.deepEqual(writes, [["reply"]]);
  await act(async () =>
    observer.callback([{ target: body, isIntersecting: true }]),
  );
  assert.equal(writes.length, 1);
  const retired = observer;
  await act(async () =>
    root.render(
      React.createElement(Host, { focused: true, viewId: "replacement-view" }),
    ),
  );
  await act(async () =>
    retired.callback([{ target: body, isIntersecting: true }]),
  );
  assert.equal(
    writes.length,
    1,
    "same canonical reply rejects retired view callbacks",
  );
  observer = observers.at(-1);
  await act(async () =>
    observer.callback([{ target: body, isIntersecting: true }]),
  );
  assert.equal(
    writes.length,
    2,
    "replacement view has its own observation lifecycle",
  );
  await act(async () => root.unmount());
  container.remove();
});

async function mountRows({ mode, revealedAt = null, pendingList = false }) {
  document.hasFocus = () => true;
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "visible",
  });
  const observers = [];
  globalThis.IntersectionObserver = class {
    nodes = [];
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe(node) {
      node.getClientRects = () => [{}];
      this.nodes.push(node);
    }
    unobserve() {}
    disconnect() {}
  };
  const messages = [
    { id: "known", createdAt: 10 },
    { id: "later", createdAt: 20 },
  ];
  const reads = [];
  const onReveal = (rows) => reads.push(...rows.map(({ id }) => id));
  function Rows() {
    const ref = React.useRef(null);
    useVisibleThreadReplies(
      ref,
      pendingList ? [] : messages,
      onReveal,
      "root",
      "scope",
      { mode, revealedAt, painted: messages },
    );
    return React.createElement(
      "div",
      { ref },
      messages.map(({ id }) =>
        React.createElement(
          "div",
          { key: id, "data-testid": "message-row", "data-message-id": id },
          React.createElement(
            "div",
            { "data-testid": "message-body", tabIndex: 0 },
            id,
          ),
          React.createElement("button", { type: "button" }, "React"),
        ),
      ),
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(React.createElement(Rows)));
  const body = (id) => container.querySelector(`[data-message-id="${id}"] div`);
  const show = (id, ratio, height = 20) =>
    act(async () =>
      observers.at(-1).callback([
        {
          target: body(id),
          isIntersecting: ratio > 0,
          intersectionRatio: ratio,
          intersectionRect: { height },
        },
      ]),
    );
  return {
    body,
    container,
    observers,
    reads,
    show,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("explicit mode: an auto-expanded reply stays unread until clicked or Shift+U", async () => {
  const view = await mountRows({ mode: "explicit" });
  assert.equal(view.observers.length, 0, "nothing watches the viewport");
  await act(async () =>
    view.container
      .querySelector('[data-message-id="known"] button')
      .dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  assert.deepEqual(view.reads, [], "a row control is not a read");
  await act(async () =>
    view
      .body("known")
      .dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  assert.deepEqual(view.reads, ["known"]);
  const key = (init) =>
    act(async () =>
      view
        .body("later")
        .dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, ...init }),
        ),
    );
  await key({ key: "u" });
  await key({ key: "U", shiftKey: true, metaKey: true });
  assert.deepEqual(view.reads, ["known"]);
  await key({ key: "U", shiftKey: true });
  assert.deepEqual(view.reads, ["known", "later"]);
  await view.unmount();
});

test("explicit mode: a deliberate reveal never covers a later arrival", async () => {
  const view = await mountRows({ mode: "explicit", revealedAt: 10 });
  assert.equal(view.observers.at(-1).nodes.length, 1);
  await view.show("known", 1);
  await view.show("later", 1);
  assert.deepEqual(view.reads, ["known"]);
  await view.unmount();
});

test("after-seen mode: half the row for an uninterrupted second", async () => {
  const view = await mountRows({ mode: "after-seen" });
  await view.show("known", 0.4);
  await wait(1_100);
  assert.deepEqual(view.reads, [], "less than half shown");
  await view.show("known", 0.6);
  await wait(700);
  await view.show("known", 0.2);
  await view.show("known", 0.6);
  await wait(700);
  assert.deepEqual(view.reads, [], "an interruption restarts the clock");
  await wait(500);
  assert.deepEqual(view.reads, ["known"]);
  await view.show("later", 0.1, 120);
  await wait(1_100);
  assert.deepEqual(view.reads, ["known", "later"], "96 px of a tall row");
  await view.unmount();
});

test("after-seen mode: losing focus cancels a running clock", async () => {
  const view = await mountRows({ mode: "after-seen" });
  await view.show("known", 1);
  await wait(500);
  document.hasFocus = () => false;
  await act(async () => window.dispatchEvent(new Event("blur")));
  await wait(900);
  assert.deepEqual(view.reads, []);
  await view.unmount();
});

test("explicit mode: a painted reply stays clickable while a newer list is prepared", async () => {
  const view = await mountRows({ mode: "explicit", pendingList: true });
  await act(async () =>
    view
      .body("known")
      .dispatchEvent(new MouseEvent("click", { bubbles: true })),
  );
  assert.deepEqual(view.reads, ["known"]);
  await view.unmount();
});
