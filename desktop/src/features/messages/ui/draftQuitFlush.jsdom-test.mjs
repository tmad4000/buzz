import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { useDraftPersistLifecycle } from "@/features/messages/ui/useDraftPersistSnapshot";
import {
  clearAllDrafts,
  initDraftStore,
  loadDraftEntry,
  persistDraftEntry,
} from "@/features/messages/lib/useDrafts";

// Unmount cleanup never runs when the app quits, reloads, updates or crashes,
// so an unsent draft must already be in storage by then.
async function mountEditor(draftKey) {
  const editor = {};
  function Editor() {
    const content = React.useRef("");
    const spoileredAttachmentUrlsRef = React.useRef(new Set());
    const { trackAuthoredContent } = useDraftPersistLifecycle({
      effectiveDraftKey: draftKey,
      channelId: "channel",
      loadDraft: loadDraftEntry,
      persistDraft: persistDraftEntry,
      getMentionRefs: () => [],
      restoreMentionRefs: () => {},
      livePendingImeta: [],
      setPendingImeta: () => {},
      setContent: (text) => {
        content.current = text;
      },
      clearContent: () => {
        content.current = "";
      },
      setSpoileredAttachmentUrls: () => {},
      spoileredAttachmentUrlsRef,
      syncComposerContentFromEditor: () => content.current,
    });
    editor.type = (text) => {
      content.current = text;
      trackAuthoredContent(text);
    };
    // A send clears the editor without an authored edit.
    editor.clearForSend = () => {
      content.current = "";
    };
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(React.createElement(Editor)));
  return { editor, unmount: () => act(async () => root.unmount()) };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a typed draft is written through without unmounting", async () => {
  clearAllDrafts();
  initDraftStore("quit-owner", "wss://quit-test.invalid");
  const { editor, unmount } = await mountEditor("channel-a");
  await act(async () => editor.type("half a thought"));
  assert.equal(loadDraftEntry("channel-a"), undefined);
  await act(async () => wait(900));
  assert.equal(loadDraftEntry("channel-a")?.content, "half a thought");
  await unmount();
});

test("hiding or unloading the window flushes immediately", async () => {
  clearAllDrafts();
  initDraftStore("quit-owner", "wss://quit-test.invalid");
  const { editor, unmount } = await mountEditor("channel-b:thread-root");
  await act(async () => editor.type("thread reply in progress"));
  await act(async () => window.dispatchEvent(new Event("pagehide")));
  assert.equal(
    loadDraftEntry("channel-b:thread-root")?.content,
    "thread reply in progress",
  );
  await unmount();
});

test("a send that clears the editor is not resurrected by a pending flush", async () => {
  clearAllDrafts();
  initDraftStore("quit-owner", "wss://quit-test.invalid");
  const { editor, unmount } = await mountEditor("channel-c");
  await act(async () => editor.type("sent right away"));
  editor.clearForSend();
  await act(async () => wait(900));
  assert.equal(loadDraftEntry("channel-c"), undefined);
  await unmount();
});
