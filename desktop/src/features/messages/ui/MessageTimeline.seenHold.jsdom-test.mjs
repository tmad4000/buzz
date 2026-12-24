import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";

import {
  TimelineViewContext,
  useTimelineView,
} from "../../channels/ui/TimelineViewContext.tsx";
import { markChannelTimelineAuthoritative } from "../lib/channelTimelineAuthority.ts";
import {
  useStaleEntryRevalidation,
  withSeenHeld,
} from "./useStaleEntryRevalidation.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Execute MessageTimeline's own wiring: the revalidation hold, the held view
// and the list wrapper are taken from its source, so dropping the Provider
// (or feeding it the unheld view) fails here, not only in the helper test.
const source = ts.createSourceFile(
  "MessageTimeline.tsx",
  readFileSync(new URL("./MessageTimeline.tsx", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const declarations = new Map();
(function visit(node) {
  if (ts.isVariableDeclaration(node) && node.initializer)
    declarations.set(
      node.name.getText(source),
      node.initializer.getText(source),
    );
  ts.forEachChild(node, visit);
})(source);
const js = (name) => {
  const text = declarations.get(name);
  assert.ok(text, `MessageTimeline declares ${name}`);
  return ts
    .transpile(`(${text})`, {
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      alwaysStrict: false,
    })
    .trim()
    .replace(/;$/, "");
};
const useTimelineWiring = new Function(
  "React",
  "useTimelineView",
  "useStaleEntryRevalidation",
  "withSeenHeld",
  "TimelineViewContext",
  "TimelinePaintSnapshotCapture",
  "paintSnapshot",
  "channelId",
  "scrollContainerDomKey",
  "scrollContainerRef",
  "list",
  `const timelineView = ${js("timelineView")};
   const awaitingConfirmation = ${js("awaitingConfirmation")};
   const seenHeldTimelineView = ${js("seenHeldTimelineView")};
   const withPaintSnapshotCapture = ${js("withPaintSnapshotCapture")};
   return withPaintSnapshotCapture(list);`,
);

test("MessageTimeline hands rows a view without after-seen reading until the window is confirmed", async () => {
  const client = new QueryClient();
  client.setQueryData(["channel-messages", "a"], [{ id: "cached" }]);
  const onSeen = () => {};
  const outer = { mode: "threads", channelRead: { onSeen } };
  const rowSaw = [];
  function Row() {
    rowSaw.push(useTimelineView().channelRead?.onSeen);
    return null;
  }
  function Timeline() {
    return useTimelineWiring(
      React,
      useTimelineView,
      useStaleEntryRevalidation,
      withSeenHeld,
      TimelineViewContext,
      () => null,
      { queryClient: client },
      "a",
      "a:key",
      { current: null },
      React.createElement(Row),
    );
  }
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      React.createElement(
        TimelineViewContext.Provider,
        { value: outer },
        React.createElement(Timeline),
      ),
    ),
  );
  assert.ok(rowSaw.length > 0);
  assert.equal(rowSaw.at(-1), undefined, "held while revalidating");
  await act(() =>
    client
      .fetchQuery({
        queryKey: ["channel-messages", "a"],
        queryFn: () => Promise.reject(new Error("relay down")),
        retry: false,
      })
      .catch(() => {}),
  );
  assert.equal(rowSaw.at(-1), undefined, "a failed fetch does not release");
  act(() => markChannelTimelineAuthoritative(client, "a"));
  assert.equal(rowSaw.at(-1), onSeen, "released once confirmed");
  act(() => root.unmount());
});
