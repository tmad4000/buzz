import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { restoreReadingPosition } from "./timelineReadingPosition.ts";

class EventTargetShim {
  listeners = new Map();
  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener(type, listener) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter(
        (current) => current !== listener,
      ),
    );
  }
  dispatchEvent(event) {
    for (const listener of this.listeners.get(event.type) ?? [])
      listener(event);
    return true;
  }
}

class ElementShim extends EventTargetShim {
  constructor(firstElementChild = null) {
    super();
    this.firstElementChild = firstElementChild;
    this.children = [];
    this.childNodes = [];
    this.isContentEditable = false;
    this.nodeName = "DIV";
    this.tagName = "DIV";
    this.nodeType = 1;
    this.namespaceURI = "http://www.w3.org/1999/xhtml";
    this.dataset = {};
    this.style = {};
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
  }
  get ownerDocument() {
    return globalThis.document;
  }
  appendChild(child) {
    this.children.push(child);
    this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    this.children = this.children.filter((current) => current !== child);
    this.childNodes = this.childNodes.filter((current) => current !== child);
    return child;
  }
  insertBefore(child, reference) {
    const index = this.children.indexOf(reference);
    if (index < 0) return this.appendChild(child);
    this.children.splice(index, 0, child);
    this.childNodes.splice(index, 0, child);
    return child;
  }
  closest() {
    return null;
  }
  getBoundingClientRect() {
    return { top: 0, bottom: this.clientHeight, height: this.clientHeight };
  }
  querySelectorAll() {
    return [];
  }
  contains(target) {
    return this === target || this.firstElementChild?.contains(target) === true;
  }
}

globalThis.document = {
  addEventListener() {},
  createElement: () => new ElementShim(),
  get defaultView() {
    return globalThis.window;
  },
  nodeType: 9,
  removeEventListener() {},
};

const animationFrames = new Map();
let nextAnimationFrameId = 1;
globalThis.requestAnimationFrame = (callback) => {
  const id = nextAnimationFrameId++;
  animationFrames.set(id, callback);
  return id;
};
globalThis.cancelAnimationFrame = (id) => animationFrames.delete(id);
globalThis.HTMLElement = ElementShim;
globalThis.HTMLDivElement = ElementShim;
globalThis.Node = ElementShim;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
process.env.IS_REACT_ACT_ENVIRONMENT = "true";
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: new EventTargetShim(),
});
globalThis.window.HTMLIFrameElement = ElementShim;

const resizeObservers = [];
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
    resizeObservers.push(this);
  }
  disconnect() {}
  observe(target) {
    this.targets = [...(this.targets ?? []), target];
  }
};

import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useVirtualizedBottomSettle } from "./useVirtualizedBottomSettle.ts";

function flushAnimationFrames() {
  const callbacks = [...animationFrames.values()];
  animationFrames.clear();
  for (const callback of callbacks) callback(performance.now());
}

function Harness({ apiRef, hostRef, itemsLengthRef, listRef }) {
  apiRef.current = useVirtualizedBottomSettle(hostRef, listRef, itemsLengthRef);
  return null;
}

async function mountHarness() {
  animationFrames.clear();
  resizeObservers.length = 0;
  const content = new ElementShim();
  const scroller = new ElementShim(content);
  const host = new ElementShim(scroller);
  const writes = [];
  const refs = {
    api: { current: null },
    host: { current: host },
    itemsLength: { current: 5 },
    list: {
      current: {
        scrollToIndex(index, options) {
          writes.push({ index, options });
        },
      },
    },
  };
  const root = createRoot(new ElementShim());
  await act(async () => {
    root.render(
      React.createElement(Harness, {
        apiRef: refs.api,
        hostRef: refs.host,
        itemsLengthRef: refs.itemsLength,
        listRef: refs.list,
      }),
    );
  });
  return { content, refs, root, scroller, writes };
}

test("bottom intent follows arbitrarily late virtual geometry changes", async () => {
  const { content, refs, root, scroller, writes } = await mountHarness();
  refs.api.current.settle();
  assert.deepEqual(writes, [{ index: 4, options: { align: "end" } }]);

  const geometryObserver = resizeObservers.find((observer) =>
    observer.targets?.includes(content),
  );
  assert.ok(geometryObserver);
  geometryObserver.callback();
  flushAnimationFrames();
  assert.equal(writes.length, 2);

  // There is no deadline: another geometry change much later still re-pins.
  geometryObserver.callback();
  flushAnimationFrames();
  assert.equal(writes.length, 3);

  // Viewport changes also move the physical floor without resizing content.
  assert.ok(geometryObserver.targets.includes(scroller));
  geometryObserver.callback();
  flushAnimationFrames();
  assert.equal(writes.length, 4);
  await act(async () => root.unmount());
});

test("settled geometry cannot feed another virtualizer bottom measurement loop", async () => {
  const { content, refs, root, writes } = await mountHarness();
  const list = refs.list.current;
  Object.assign(list, {
    scrollSize: 1200,
    viewportSize: 400,
    scrollOffset: 800,
  });
  refs.api.current.settle();
  const observer = resizeObservers.find((entry) =>
    entry.targets?.includes(content),
  );
  for (let index = 0; index < 20; index++) {
    observer.callback();
    flushAnimationFrames();
  }
  assert.equal(
    writes.length,
    0,
    "already-settled extent needs no scroll command",
  );
  list.scrollSize = 1400;
  observer.callback();
  flushAnimationFrames();
  assert.equal(writes.length, 1, "a genuinely new floor still settles");
  list.scrollOffset = 1000;
  observer.callback();
  flushAnimationFrames();
  assert.equal(writes.length, 1, "settlement does not trigger another pin");
  await act(async () => root.unmount());
});

test("hovering a message retires scheduled bottom pin before its Reply action moves", async () => {
  const { content, refs, root, scroller, writes } = await mountHarness();
  refs.api.current.settle();
  const observer = resizeObservers.find((entry) =>
    entry.targets?.includes(content),
  );
  observer.callback();
  const rowBody = new ElementShim();
  content.firstElementChild = rowBody;
  rowBody.dataset.messageId = "child";
  rowBody.closest = (selector) =>
    selector === "[data-message-id]" ? rowBody : null;
  scroller.dispatchEvent({ type: "pointermove", target: rowBody });
  flushAnimationFrames();
  for (let index = 0; index < 20; index++) {
    observer.callback();
    flushAnimationFrames();
  }
  assert.equal(
    writes.length,
    1,
    "pending row resize cannot override message interaction",
  );
  refs.api.current.settle();
  assert.equal(
    writes.length,
    2,
    "a later explicit own-send intent can settle again",
  );
  await act(async () => root.unmount());
  assert.equal(scroller.listeners.get("pointermove")?.length, 0);
});

for (const eventType of ["pointerdown", "touchmove", "wheel", "keydown"]) {
  test(`${eventType} transfers ownership away from bottom intent`, async () => {
    const { content, refs, root, scroller, writes } = await mountHarness();
    refs.api.current.settle();
    const target = eventType === "keydown" ? window : scroller;
    target.dispatchEvent({
      altKey: false,
      ctrlKey: false,
      key: eventType === "keydown" ? "PageUp" : undefined,
      metaKey: false,
      target:
        eventType === "keydown"
          ? scroller
          : eventType === "pointerdown"
            ? scroller
            : undefined,
      type: eventType,
    });

    resizeObservers
      .find((observer) => observer.targets?.includes(content))
      .callback();
    flushAnimationFrames();
    assert.equal(writes.length, 1);
    await act(async () => root.unmount());
    assert.equal(
      scroller.listeners.get(eventType)?.length ?? 0,
      0,
      `${eventType} listener is removed on unmount`,
    );
  });
}

test("descendant interaction and outside navigation preserve bottom intent", async () => {
  const { content, refs, root, scroller, writes } = await mountHarness();
  refs.api.current.settle();
  const rowControl = new ElementShim();
  scroller.firstElementChild.firstElementChild = rowControl;

  scroller.dispatchEvent({ target: rowControl, type: "pointerdown" });
  window.dispatchEvent({
    altKey: false,
    ctrlKey: false,
    key: "PageUp",
    metaKey: false,
    target: new ElementShim(),
    type: "keydown",
  });
  resizeObservers
    .find((observer) => observer.targets?.includes(content))
    .callback();
  flushAnimationFrames();

  assert.equal(writes.length, 2);
  await act(async () => root.unmount());
});

test("Ctrl+wheel zoom preserves bottom intent through geometry reflow", async () => {
  const { content, refs, root, scroller, writes } = await mountHarness();
  refs.api.current.settle();

  scroller.dispatchEvent({ ctrlKey: true, deltaY: -100, type: "wheel" });
  resizeObservers
    .find((observer) => observer.targets?.includes(content))
    .callback();
  flushAnimationFrames();

  assert.equal(writes.length, 2);
  await act(async () => root.unmount());
});

test("typing and editable navigation keys preserve bottom intent", async () => {
  const { content, refs, root, writes } = await mountHarness();
  refs.api.current.settle();

  window.dispatchEvent({
    altKey: false,
    ctrlKey: false,
    key: "a",
    metaKey: false,
    target: null,
    type: "keydown",
  });
  const editable = new ElementShim();
  editable.isContentEditable = true;
  window.dispatchEvent({
    altKey: false,
    ctrlKey: false,
    key: "ArrowUp",
    metaKey: false,
    target: editable,
    type: "keydown",
  });

  resizeObservers
    .find((observer) => observer.targets?.includes(content))
    .callback();
  flushAnimationFrames();
  assert.equal(writes.length, 2);
  await act(async () => root.unmount());
});

test("public mounted-row restoration retires bottom intent before measurement churn", async () => {
  const source = ts.createSourceFile(
    "MessageTimeline.tsx",
    readFileSync(new URL("./MessageTimeline.tsx", import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let restore;
  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(source) === "restoreReadingPosition"
    )
      restore = node.initializer.getText(source);
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(
    restore,
    "execute the actual production public restoration adapter",
  );
  const bind = new Function(
    "activeScrollContainerRef",
    "timelineVirtualizerApi",
    "messages",
    "restoreReadingPosition",
    ts.transpile(`const restore = ${restore}; return restore;`, {
      target: ts.ScriptTarget.ES2022,
    }),
  );
  const { content, refs, root, scroller, writes } = await mountHarness();
  try {
    scroller.isConnected = true;
    scroller.scrollHeight = 1200;
    scroller.clientHeight = 400;
    scroller.scrollTop = 800;
    const row = new ElementShim();
    row.dataset.messageId = "target";
    row.getBoundingClientRect = () => ({
      top: 500 - scroller.scrollTop,
      bottom: 540 - scroller.scrollTop,
      height: 40,
    });
    scroller.querySelectorAll = () => [row];
    scroller.contains = (node) => node === row;
    refs.api.current.settle();
    const observer = resizeObservers.find((entry) =>
      entry.targets?.includes(content),
    );
    observer.callback(); // A pending bottom correction must also be canceled.
    const pins = writes.length;
    const restorePublic = bind(
      { current: scroller },
      {
        beginReadingRestoration: refs.api.current.beginReadingRestoration,
        scrollToMessage() {
          throw new Error("mounted row must not require index realization");
        },
      },
      [{ id: "target" }],
      restoreReadingPosition,
    );
    const stop = restorePublic({
      id: "target",
      offset: 100,
      pixel: 400,
      neighbors: [],
    });
    for (let n = 0; n < 5; n++) flushAnimationFrames();
    assert.equal(
      scroller.scrollTop,
      400,
      "restoration reaches the saved reading position",
    );
    assert.equal(row.getBoundingClientRect().top, 100);
    for (let n = 0; n < 12; n++) {
      scroller.scrollHeight += 16;
      observer.callback();
      flushAnimationFrames();
    }
    assert.equal(
      writes.length,
      pins,
      "measurement churn cannot re-pin the restored reader to the tail",
    );
    assert.equal(
      row.getBoundingClientRect().top,
      100,
      "restored row stays at its viewport Y",
    );
    stop();
  } finally {
    await act(async () => root.unmount());
  }
});

test("the scroller keeps header scroll padding only away from its live bottom", async () => {
  const { refs, root, scroller } = await mountHarness();
  void refs;
  Object.assign(scroller, { clientHeight: 631, scrollHeight: 1233 });
  scroller.scrollTop = 602;
  scroller.dispatchEvent({ type: "scroll", target: scroller });
  assert.equal(
    scroller.style.scrollPaddingTop,
    "",
    "no padding at the bottom: it only nudged clamped reveals by 1px",
  );
  scroller.scrollTop = 200;
  scroller.dispatchEvent({ type: "scroll", target: scroller });
  assert.match(
    scroller.style.scrollPaddingTop,
    /--channel-top-chrome-height/,
    "in history an adopted reveal lands below the floating header",
  );
  scroller.scrollTop = 600;
  scroller.dispatchEvent({ type: "scroll", target: scroller });
  assert.equal(scroller.style.scrollPaddingTop, "");
  await act(async () => root.unmount());
});
