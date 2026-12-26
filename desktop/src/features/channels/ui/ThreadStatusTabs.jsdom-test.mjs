import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const { ThreadStatusTabs } = await import("./ChannelThreadStatusView.tsx");
const { useChannelThreadTab } = await import("./channelThreadStatus.ts");

let root;
let host;
let seen;
function Probe({ channelId }) {
  seen = useChannelThreadTab(channelId);
  return null;
}
async function render(props) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(ThreadStatusTabs, props),
        React.createElement(Probe, { channelId: props.channelId }),
      ),
    ),
  );
}
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const select = () =>
  host.querySelector('[data-testid="thread-status-tab-select"]');

test("one labelled select in the header row switches the channel's thread view", async () => {
  await render({ channelId: "tabs-a" });
  assert.equal(select().getAttribute("aria-label"), "Channel threads");
  assert.deepEqual(
    [...select().options].map((option) => [option.value, option.textContent]),
    [
      ["messages", "Messages"],
      ["open", "Open"],
      ["done", "Done"],
    ],
  );
  assert.equal(seen, "messages");
  await act(async () => {
    select().value = "open";
    select().dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  assert.equal(seen, "open");
  assert.equal(select().value, "open");
  // Another channel keeps its own selection.
  await act(async () => root.unmount());
  host.remove();
  await render({ channelId: "tabs-b" });
  assert.equal(seen, "messages");
});

test("compact mode drops the prefix so the header row does not grow", async () => {
  await render({ channelId: "tabs-c", compact: true });
  const label = host.querySelector('[data-testid="thread-status-tabs"]');
  assert.equal(label.textContent.startsWith("Show"), false);
  assert.equal(label.title, "Channel threads: Messages");
  assert.ok(label.querySelector('svg[aria-hidden="true"]'));
  assert.equal(select().getAttribute("aria-label"), "Channel threads");
});
