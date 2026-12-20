import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Bead buzz-lanes-04t: one header-height token for the channel timeline's top
// padding and its scroll padding. On 11.9 the measured header is ~92px, and
// ~208px when it wraps beside the Threads rail and a thread pane, but g1d's
// scroll padding was a fixed var(--channel-top-chrome-height, 4.5rem) = 72px.
// So inline-threads.spec.ts:1282 landed a revealed Reply at top=80 under a
// 208px header (d119-fxis.log).

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("every timeline header padding class spells the one inset token", async () => {
  const { TIMELINE_HEADER_INSET, channelChrome } = await import(
    "./chromeLayout.ts"
  );
  assert.equal(
    channelChrome.timelineScrollerPadding,
    `pt-[${TIMELINE_HEADER_INSET}]`,
  );
  assert.equal(
    channelChrome.timelineScrollerPaddingWithGap,
    `pt-[calc(${TIMELINE_HEADER_INSET}+0.5rem)]`,
  );
});

test("g1d's header scroll padding is the same token as the scroller padding", async () => {
  const { TIMELINE_HEADER_INSET } = await import("./chromeLayout.ts");
  const { TIMELINE_HEADER_SCROLL_PADDING } = await import(
    "../../features/messages/ui/virtualizedReadingAnchor.ts"
  );
  assert.equal(TIMELINE_HEADER_SCROLL_PADDING, TIMELINE_HEADER_INSET);
});

test("no timeline view keeps a fixed 4.5rem header padding", () => {
  for (const path of [
    "features/messages/ui/MessageTimeline.tsx",
    "features/messages/ui/TimelineMessageList.tsx",
    "features/messages/ui/virtualizedReadingAnchor.ts",
    "features/channels/ui/ChannelThreadStatusView.tsx",
  ])
    assert.doesNotMatch(
      read(path),
      /--channel-top-chrome-height,\s*4\.5rem/,
      `${path} still pads the timeline by a fixed 4.5rem`,
    );
});
