import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

import { TimelinePaintSnapshotOverlay } from "./TimelinePaintSnapshotOverlay.tsx";
import { withoutHostSelectors } from "./timelinePaintSnapshot.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// The landing poll is frame-driven: tests step frames by hand.
let frames = new Map();
let nextFrame = 1;
globalThis.requestAnimationFrame = (callback) => {
  const id = nextFrame++;
  frames.set(id, callback);
  return id;
};
globalThis.cancelAnimationFrame = (id) => {
  frames.delete(id);
};
function stepFrames(count) {
  for (let index = 0; index < count; index += 1) {
    const due = frames;
    frames = new Map();
    act(() => {
      for (const callback of due.values()) callback(performance.now());
    });
  }
}

function snapshotCopy() {
  const host = document.createElement("div");
  const scroller = document.createElement("div");
  const row = document.createElement("div");
  row.dataset.messageId = "m1";
  scroller.append(row);
  host.append(scroller);
  return {
    anchor: null,
    host,
    innerAncestors: [],
    source: undefined,
    width: 0,
  };
}

/** The real list container: empty (still mounting) until `land()`. */
function realContainer() {
  const container = document.createElement("div");
  const scroller = document.createElement("div");
  scroller.dataset.buzzConversationScroll = "true";
  container.append(scroller);
  document.body.append(container);
  return {
    container,
    land() {
      const row = document.createElement("div");
      row.dataset.messageId = "m1";
      scroller.append(row);
    },
    scroller,
  };
}

function renderOverlay(container, strict) {
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  let handOvers = 0;
  const containerRef = { current: container };
  const snapshot = snapshotCopy();
  const element = React.createElement(TimelinePaintSnapshotOverlay, {
    containerRef,
    onHandOver: () => {
      handOvers += 1;
    },
    snapshot,
  });
  act(() =>
    root.render(
      strict ? React.createElement(React.StrictMode, null, element) : element,
    ),
  );
  return {
    handOvers: () => handOvers,
    overlay: mount.querySelector("[data-paint-snapshot]"),
    unmount: () => {
      act(() => root.unmount());
      mount.remove();
    },
  };
}

test("StrictMode's second layout-effect run reuses the copy's shadow root", () => {
  const { container } = realContainer();
  const errors = [];
  const onError = (event) => errors.push(event.error ?? event);
  window.addEventListener("error", onError);
  const view = renderOverlay(container, true);
  window.removeEventListener("error", onError);
  assert.deepEqual(errors, []);
  assert.equal(view.overlay?.dataset.paintSnapshot, "painted");
  assert.equal(view.handOvers(), 0);
  view.unmount();
  container.remove();
});

test("pointer input is held until the real list has landed, then the copy hands over", () => {
  const { container, land, scroller } = realContainer();
  const view = renderOverlay(container, false);
  let delivered = 0;
  for (const type of ["click", "contextmenu", "wheel"]) {
    scroller.addEventListener(type, () => {
      delivered += 1;
    });
  }
  const click = () =>
    scroller.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  click();
  scroller.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  scroller.dispatchEvent(
    new WheelEvent("wheel", { bubbles: true, cancelable: true }),
  );
  // A key while still mounting never reveals a skeleton.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
  assert.equal(delivered, 0);
  assert.equal(view.handOvers(), 0);
  // Rows exist but the landing has not settled: still held, still covered.
  land();
  stepFrames(1);
  click();
  assert.equal(delivered, 0);
  assert.equal(view.handOvers(), 0);
  // Geometry holds for the settle frames: the copy hands over.
  stepFrames(5);
  assert.equal(view.handOvers(), 1);
  view.unmount();
  // Once the copy is gone, input reaches the real list.
  click();
  assert.equal(delivered, 1);
  container.remove();
});

test("input outside the timeline is left alone", () => {
  const { container } = realContainer();
  const view = renderOverlay(container, false);
  const sidebar = document.createElement("button");
  document.body.append(sidebar);
  let delivered = 0;
  sidebar.addEventListener("click", () => {
    delivered += 1;
  });
  sidebar.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  assert.equal(delivered, 1);
  assert.equal(view.handOvers(), 0);
  sidebar.remove();
  view.unmount();
  container.remove();
});

test("the copy's styles drop :host so the app's :root overrides inherit", () => {
  assert.equal(
    withoutHostSelectors(
      ":root, :host { --text-sm: 0.875rem; }\n.a { color: red; }",
    ),
    ":root { --text-sm: 0.875rem; }\n.a { color: red; }",
  );
  assert.equal(
    withoutHostSelectors(":host, :root { --x: 1; }"),
    ":root { --x: 1; }",
  );
  assert.equal(
    withoutHostSelectors(".host-pill, .b { }"),
    ".host-pill, .b { }",
  );
});
