import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const { useReadingSpotPersistence } = await import(
  "./useReadingSpotPersistence.ts"
);
const { useThreadPanelWidth } = await import(
  "../../../shared/hooks/useThreadPanelWidth.ts"
);
const { loadCommunityReadingAnchor, saveCommunityReadingAnchor } = await import(
  "../../communities/communityNavigationStorage.ts"
);
const {
  armSpotAnchor,
  beginSpotScope,
  resetLaunchSpotStateForTests,
  setActiveSpotScope,
} = await import("../../communities/launchSpot.ts");

const ALICE = "a".repeat(64);
const messages = [
  { id: "m1", createdAt: 10 },
  { id: "m2", createdAt: 20 },
  { id: "m4", createdAt: 40 },
];

function fakeTimeline({
  scrollTop = 100,
  floor = false,
  landed = { value: true },
} = {}) {
  const container = document.createElement("div");
  // Saves listen in the document capture phase, as for the live timeline.
  document.body.append(container);
  Object.defineProperty(container, "scrollHeight", { value: 1000 });
  Object.defineProperty(container, "clientHeight", { value: 400 });
  container.scrollTop = floor ? 600 : scrollTop;
  const calls = [];
  const handle = {
    getReadingContainer: () => container,
    captureReadingPosition: () => {
      calls.push("capture");
      return { id: "m2", offset: -7, pixel: 100, neighbors: ["m1", "m4"] };
    },
    hasCompletedInitialLanding: () => landed.value,
    restoreToMessage: (id, offset) => {
      calls.push(["restore", { id, offset }]);
      return true;
    },
  };
  // Any other access (read markers, jumps, bottom pins) is a side effect.
  const timeline = {
    current: new Proxy(handle, {
      get(target, key) {
        if (!(key in target)) calls.push(`unexpected:${String(key)}`);
        return target[key];
      },
    }),
  };
  return { calls, container, timeline };
}

async function mount(props) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Harness(current) {
    useReadingSpotPersistence(current);
    return null;
  }
  await act(async () => root.render(React.createElement(Harness, props)));
  return {
    rerender: (next) =>
      act(async () => root.render(React.createElement(Harness, next))),
    unmount: () => act(async () => root.unmount()),
  };
}

function reset() {
  localStorage.clear();
  sessionStorage.clear();
  resetLaunchSpotStateForTests();
  setActiveSpotScope("alpha", ALICE);
  beginSpotScope("alpha", ALICE);
}

test("restores the saved anchor once and does nothing else", async () => {
  reset();
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "m2",
    offset: -7,
    createdAt: 20,
    neighbors: ["m1"],
  });
  armSpotAnchor("alpha", ALICE, "general");
  const { calls, timeline } = fakeTimeline();
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  await view.rerender({
    channelId: "general",
    isLoading: false,
    messages: [...messages],
    timeline,
  });
  const restores = calls.filter((call) => call[0] === "restore");
  assert.equal(restores.length, 1);
  assert.equal(restores[0][1].id, "m2");
  assert.equal(restores[0][1].offset, -7);
  assert.deepEqual(
    calls.filter(
      (call) => typeof call === "string" && call.startsWith("unexpected"),
    ),
    [],
  );
  await view.unmount();
});

test("a deleted anchor restores to the nearest surviving message after the history wait", async () => {
  reset();
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "gone",
    offset: 3,
    createdAt: 38,
    neighbors: ["also-gone"],
  });
  armSpotAnchor("alpha", ALICE, "general");
  const { calls, timeline } = fakeTimeline();
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  assert.equal(calls.filter((call) => call[0] === "restore").length, 0);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 4_100)));
  // Nearest surviving by created_at (38 -> m4), landed at the viewport top.
  const [, landing] = calls.find((call) => call[0] === "restore");
  assert.deepEqual(landing, { id: "m4", offset: 0 });
  await view.unmount();
});

test("a restore never settles on the startup head before the history window arrives", async () => {
  reset();
  // The saved row (m2) is older than the persisted startup head (m7, m8).
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "m2",
    offset: -7,
    createdAt: 20,
    neighbors: ["m1", "m3"],
  });
  armSpotAnchor("alpha", ALICE, "general");
  const head = [
    { id: "m7", createdAt: 70 },
    { id: "m8", createdAt: 80 },
  ];
  const { calls, timeline } = fakeTimeline();
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages: head,
    timeline,
  });
  // Before the fix this landed on the nearest head row (m7) and consumed
  // the anchor; the real window arriving later could never restore it.
  assert.equal(calls.filter((call) => call[0] === "restore").length, 0);
  await view.rerender({
    channelId: "general",
    isLoading: false,
    messages: [
      { id: "m1", createdAt: 10 },
      { id: "m2", createdAt: 20 },
      ...head,
    ],
    timeline,
  });
  const restores = calls.filter((call) => call[0] === "restore");
  assert.equal(restores.length, 1);
  assert.deepEqual(restores[0][1], { id: "m2", offset: -7 });
  await view.unmount();
});

test("waits for loading and never restores an unarmed channel", async () => {
  reset();
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "m2",
    offset: 0,
    createdAt: 20,
    neighbors: [],
  });
  armSpotAnchor("alpha", ALICE, "general");
  const { calls, timeline } = fakeTimeline();
  const view = await mount({
    channelId: "random",
    isLoading: false,
    messages,
    timeline,
  });
  await view.rerender({
    channelId: "general",
    isLoading: true,
    messages,
    timeline,
  });
  assert.equal(calls.filter((call) => call[0] === "restore").length, 0);
  await view.rerender({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  assert.equal(calls.filter((call) => call[0] === "restore").length, 1);
  await view.unmount();
});

test("persists the reading anchor on scroll and on hide; floor clears it", async () => {
  reset();
  const { container, timeline } = fakeTimeline();
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  await act(async () => {
    container.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 450));
  });
  assert.deepEqual(loadCommunityReadingAnchor("alpha", ALICE, "general"), {
    id: "m2",
    offset: -7,
    createdAt: 20,
    neighbors: ["m1", "m4"],
  });
  container.scrollTop = 600;
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
  });
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "general"), null);
  // Another account's scope never sees it.
  assert.equal(
    loadCommunityReadingAnchor("alpha", "b".repeat(64), "general"),
    null,
  );
  await view.unmount();
});

test("thread pane width survives restart and adopts the legacy session value", async () => {
  reset();
  sessionStorage.setItem("buzz.desktop.thread-panel-width", "520");
  Object.defineProperty(window, "innerWidth", {
    value: 1600,
    configurable: true,
  });
  let state;
  function Harness() {
    state = useThreadPanelWidth();
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(Harness)));
  assert.equal(state.widthPx, 520);
  assert.equal(localStorage.getItem("buzz.desktop.thread-panel-width"), "520");
  await act(async () => root.unmount());

  sessionStorage.clear();
  const again = createRoot(document.createElement("div"));
  await act(async () => again.render(React.createElement(Harness)));
  assert.equal(state.widthPx, 520);
  await act(async () => state.onResetWidth());
  assert.notEqual(
    localStorage.getItem("buzz.desktop.thread-panel-width"),
    "520",
  );
  await act(async () => again.unmount());
});

test("a late arm still restores, and landing scrolls before it are not saved", async () => {
  localStorage.clear();
  resetLaunchSpotStateForTests();
  setActiveSpotScope("alpha", ALICE);
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "m2",
    offset: -7,
    createdAt: 20,
    neighbors: [],
  });
  const { calls, container, timeline } = fakeTimeline({ floor: true });
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  // The timeline lands at the floor before the shell knows the channels.
  await act(async () => {
    container.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 450));
  });
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "general")?.id, "m2");
  assert.equal(calls.filter((call) => call[0] === "restore").length, 0);
  await act(async () => {
    beginSpotScope("alpha", ALICE);
    armSpotAnchor("alpha", ALICE, "general");
  });
  const restores = calls.filter((call) => call[0] === "restore");
  assert.equal(restores.length, 1);
  assert.equal(restores[0][1].id, "m2");
  await view.unmount();
});

test("an anchor that could not be applied survives the landing until the reader reads", async () => {
  reset();
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "not-loaded",
    offset: 4,
    createdAt: null,
    neighbors: [],
  });
  armSpotAnchor("alpha", ALICE, "general");
  const { calls, container, timeline } = fakeTimeline({ floor: true });
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  assert.equal(calls.filter((call) => call[0] === "restore").length, 0);
  // The normal landing at the floor, then a hide: the saved anchor is kept.
  await act(async () => {
    container.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 450));
    window.dispatchEvent(new Event("pagehide"));
  });
  assert.equal(
    loadCommunityReadingAnchor("alpha", ALICE, "general")?.id,
    "not-loaded",
  );
  // Once the reader acts, the real position is saved again.
  await act(async () => {
    document.dispatchEvent(new Event("wheel"));
    window.dispatchEvent(new Event("pagehide"));
  });
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "general"), null);
  await view.unmount();
});

test("pane width persists only what the user chose", async () => {
  reset();
  let state;
  function Harness() {
    state = useThreadPanelWidth();
    return null;
  }
  // Never resized: mounting writes nothing.
  Object.defineProperty(window, "innerWidth", {
    value: 1600,
    configurable: true,
  });
  const first = createRoot(document.createElement("div"));
  await act(async () => first.render(React.createElement(Harness)));
  assert.equal(localStorage.getItem("buzz.desktop.thread-panel-width"), null);
  await act(async () => first.unmount());

  // A stored wide preference survives a launch in a narrow window.
  localStorage.setItem("buzz.desktop.thread-panel-width", "900");
  Object.defineProperty(window, "innerWidth", {
    value: 700,
    configurable: true,
  });
  const narrow = createRoot(document.createElement("div"));
  await act(async () => narrow.render(React.createElement(Harness)));
  assert.ok(state.widthPx < 900);
  assert.equal(localStorage.getItem("buzz.desktop.thread-panel-width"), "900");
  await act(async () => narrow.unmount());
  Object.defineProperty(window, "innerWidth", {
    value: 1600,
    configurable: true,
  });
});

test("a carried-over legacy width is not re-adopted after reset; reset at default clears", async () => {
  reset();
  Object.defineProperty(window, "innerWidth", {
    value: 1600,
    configurable: true,
  });
  sessionStorage.setItem("buzz.desktop.thread-panel-width", "520");
  let state;
  function Harness() {
    state = useThreadPanelWidth();
    return null;
  }
  const first = createRoot(document.createElement("div"));
  await act(async () => first.render(React.createElement(Harness)));
  assert.equal(state.widthPx, 520);
  assert.equal(sessionStorage.getItem("buzz.desktop.thread-panel-width"), null);
  await act(async () => state.onResetWidth());
  await act(async () => first.unmount());
  const second = createRoot(document.createElement("div"));
  await act(async () => second.render(React.createElement(Harness)));
  assert.notEqual(state.widthPx, 520);
  assert.equal(localStorage.getItem("buzz.desktop.thread-panel-width"), null);
  // Reset while already at the default still clears a stale stored value.
  localStorage.setItem("buzz.desktop.thread-panel-width", "800");
  await act(async () => state.onResetWidth());
  assert.equal(localStorage.getItem("buzz.desktop.thread-panel-width"), null);
  await act(async () => second.unmount());
});

test("a restore waits for the timeline's own first landing, then wins", async () => {
  reset();
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "m2",
    offset: -7,
    createdAt: 20,
    neighbors: [],
  });
  armSpotAnchor("alpha", ALICE, "general");
  const landed = { value: false };
  const { calls, timeline } = fakeTimeline({ landed });
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  // Before the fix the restore ran here and the timeline's later bottom
  // landing overrode it (the 11.5 RC 575 -> 593 failure).
  await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
  assert.equal(calls.filter((call) => call[0] === "restore").length, 0);
  landed.value = true;
  await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
  const restores = calls.filter((call) => call[0] === "restore");
  assert.equal(restores.length, 1);
  assert.deepEqual(restores[0][1], { id: "m2", offset: -7 });
  await view.unmount();
});

test("a landing that never completes keeps the saved spot instead of racing", async () => {
  reset();
  saveCommunityReadingAnchor("alpha", ALICE, "general", {
    id: "m2",
    offset: -7,
    createdAt: 20,
    neighbors: [],
  });
  armSpotAnchor("alpha", ALICE, "general");
  const { calls, container, timeline } = fakeTimeline({
    floor: true,
    landed: { value: false },
  });
  const view = await mount({
    channelId: "general",
    isLoading: false,
    messages,
    timeline,
  });
  // Past the 10s visible cap without a landing: no restore is attempted.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10_300)));
  assert.equal(calls.filter((call) => call[0] === "restore").length, 0);
  // A later bottom landing (floor) and a hide do not erase the saved spot.
  await act(async () => {
    container.dispatchEvent(new Event("scroll"));
    await new Promise((resolve) => setTimeout(resolve, 450));
    window.dispatchEvent(new Event("pagehide"));
  });
  assert.equal(loadCommunityReadingAnchor("alpha", ALICE, "general")?.id, "m2");
  await view.unmount();
});
