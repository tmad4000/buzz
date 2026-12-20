import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// fix/119-ec2-held-publish. inline-threads.spec.ts:8 lost clicks (the summary
// toggle, a held Send, a nested Send) on g1d builds only. Lane diagnostics
// (d119-ec2-diag2): with the timeline pinned at its bottom, Playwright's
// pre-click scroll-into-view-if-needed of the visible control nudged the
// scroller 602 -> 601, virtua set pointer-events: none on its rows for the
// scrolling window, and mousedown 10 ms later hit the bare message-timeline.
// 11.7 (no scroll-padding) never produced that nudge. g1d's static
// scroll-padding-top on the VList was the only g1d code active at that click.

function vListStyleText() {
  const file = new URL("./TimelineMessageList.tsx", import.meta.url);
  const source = ts.createSourceFile(
    "TimelineMessageList.tsx",
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const styles = [];
  const visit = (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(source) === "VList"
    )
      for (const attribute of node.attributes.properties)
        if (
          ts.isJsxAttribute(attribute) &&
          attribute.name.getText(source) === "style"
        )
          styles.push(attribute.initializer?.getText(source) ?? "");
    ts.forEachChild(node, visit);
  };
  visit(source);
  return styles;
}

test("the virtualized timeline has no static scroll padding", () => {
  const styles = vListStyleText();
  assert.equal(styles.length, 1, "one VList style prop");
  assert.doesNotMatch(styles[0], /scrollPadding/);
});

test("header scroll padding applies only away from the live bottom", async () => {
  const { syncTimelineHeaderScrollPadding, TIMELINE_HEADER_SCROLL_PADDING } =
    await import("./virtualizedReadingAnchor.ts");
  const scroller = {
    clientHeight: 631,
    scrollHeight: 1233,
    scrollTop: 602,
    style: { scrollPaddingTop: "" },
  };
  syncTimelineHeaderScrollPadding(scroller);
  assert.equal(scroller.style.scrollPaddingTop, "", "pinned at the bottom");
  scroller.scrollTop = 336;
  syncTimelineHeaderScrollPadding(scroller);
  assert.equal(
    scroller.style.scrollPaddingTop,
    TIMELINE_HEADER_SCROLL_PADDING,
    "reading history: a reveal lands below the header",
  );
  scroller.scrollTop = 601;
  syncTimelineHeaderScrollPadding(scroller);
  assert.equal(scroller.style.scrollPaddingTop, "", "back near the bottom");
});
