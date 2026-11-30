import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { AppShellProvider } from "@/app/AppShellContext";
import { useChannelRead } from "@/features/channels/ui/useChannelRead";
import { ConversationViewContext } from "./ConversationViewContext.tsx";

const message = (id, createdAt, extra = {}) => ({
  id,
  createdAt,
  pubkey: "other",
  kind: 9,
  tags: [],
  ...extra,
});

async function mount({ readMode = "explicit", position = 10 } = {}) {
  let visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  document.hasFocus = () => true;
  const writes = [];
  const state = { position, scope: "wss://one" };
  const shell = {
    readMode,
    readStateVersion: 0,
    threadReplySeenReady: true,
    getChannelReadAt: () => state.position,
    markChannelRead: (_id, at, options) => {
      const seconds = Date.parse(at) / 1_000;
      writes.push(["top", seconds, options?.topLevelOnly]);
      state.position = Math.max(state.position ?? 0, seconds);
    },
    readChannel: (id, at) => writes.push(["channel", id, at]),
  };
  const latest = {};
  function Host({ messages, exhausted }) {
    Object.assign(
      latest,
      useChannelRead({
        activeChannelId: "general",
        isMember: true,
        timelineMessages: messages,
        currentPubkey: "self",
        historyExhausted: exhausted,
        scope: state.scope,
        clearReplies: clear,
        onActed: acted,
      }),
    );
    return null;
  }
  const clear = () => writes.push(["replies"]);
  const acted = () => {};
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (messages, { focused = true, exhausted = false } = {}) =>
    act(async () =>
      root.render(
        React.createElement(
          AppShellProvider,
          { value: { ...shell, readStateVersion: writes.length } },
          React.createElement(
            ConversationViewContext.Provider,
            { value: { viewInstanceId: "v", focused, visible: true } },
            React.createElement(Host, { messages, exhausted }),
          ),
        ),
      ),
    );
  const press = (init = { key: "U", shiftKey: true }, target = document.body) =>
    act(async () =>
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      ),
    );
  return {
    state,
    latest,
    press,
    render,
    writes,
    hide: () => {
      visibility = "hidden";
    },
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
      delete document.visibilityState;
      delete document.hasFocus;
    },
  };
}

test("opening, live arrivals and focus changes never acknowledge a channel", async () => {
  const view = await mount();
  const rows = [message("a", 10), message("b", 20)];
  await view.render(rows);
  await view.render([...rows, message("c", 30)]);
  await view.render([...rows, message("c", 30)], { focused: false });
  await view.render([...rows, message("c", 30)]);
  await view.press({ key: "Escape" });
  await view.press({ key: "u" });
  assert.deepEqual(view.writes, []);
  assert.equal(view.latest.channelRead.onSeen, undefined);
  await view.unmount();
});

test("Shift+U reads the open channel, only from its focused visible view", async () => {
  const view = await mount();
  await view.render([message("a", 10), message("b", 20)], { focused: false });
  await view.press();
  assert.deepEqual(view.writes, []);
  await view.render([message("a", 10), message("b", 20)]);
  const editor = document.createElement("textarea");
  document.body.append(editor);
  await view.press(undefined, editor);
  editor.remove();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  await view.press();
  dialog.remove();
  assert.deepEqual(view.writes, [], "editors and dialogs keep the key");
  await view.press();
  assert.deepEqual(view.writes, [
    ["replies"],
    ["channel", "general", new Date(20_000).toISOString()],
  ]);
  view.hide();
  view.writes.length = 0;
  await view.press();
  assert.deepEqual(view.writes, []);
  await view.unmount();
});

test("replying acknowledges what was loaded when sending began, not later arrivals", async () => {
  const view = await mount();
  await view.render([message("a", 10), message("b", 20)]);
  const acknowledge = view.latest.captureReply();
  await view.render([message("a", 10), message("b", 20), message("c", 30)]);
  acknowledge();
  assert.deepEqual(view.writes, [["top", 20, true]]);
  await view.unmount();
});

test("after-seen mode clears only displayed messages and never past a gap", async () => {
  const view = await mount({ readMode: "after-seen" });
  const rows = [10, 20, 30, 40].map((at) => message(`m${at}`, at));
  await view.render(rows);
  assert.deepEqual(view.writes, [], "open + leave");
  await act(async () => view.latest.channelRead.onSeen([rows[3]]));
  assert.deepEqual(view.writes, [], "jumping to the end skips nothing");
  await act(async () => view.latest.channelRead.onSeen([rows[1]]));
  assert.deepEqual(view.writes, [["top", 20, true]], "scrolled halfway");
  await view.render(rows);
  await act(async () => view.latest.channelRead.onSeen([rows[2]]));
  assert.deepEqual(view.writes.at(-1), ["top", 40, true]);
  const reads = view.writes.length;
  await view.render([...rows, message("m50", 50)]);
  assert.equal(view.writes.length, reads, "a background arrival stays unread");
  await view.unmount();
});

test("after-seen mode waits for loaded history to meet the reader's position", async () => {
  const view = await mount({ readMode: "after-seen", position: 5 });
  const rows = [message("m10", 10)];
  await view.render(rows);
  await act(async () => view.latest.channelRead.onSeen(rows));
  assert.deepEqual(view.writes, []);
  await view.render(rows, { exhausted: true });
  assert.deepEqual(view.writes, [["top", 10, true]]);
  await view.unmount();
});

test("a reply that finishes after a community switch or leaving writes nothing", async () => {
  const view = await mount();
  const rows = [message("a", 10), message("b", 20)];
  await view.render(rows);
  const switched = view.latest.captureReply();
  view.state.scope = "wss://two";
  await view.render(rows);
  switched();
  const left = view.latest.captureReply();
  await view.unmount();
  left();
  assert.deepEqual(view.writes, []);
});
