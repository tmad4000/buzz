import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { createElement as h, useRef } from "react";
import { registerNavigationGuard } from "@/app/navigation/navigationGuard";
import { useInboxReplyParentCue } from "./useInboxReplyParentCue.tsx";

const parent = {
  id: "parent",
  author: "Paseo",
  body: "Earlier reply",
  tags: [["h", "channel"]],
};
const child = {
  id: "child",
  author: "Jacob",
  body: "Follow up",
  tags: [
    ["h", "channel"],
    ["e", "parent", "", "reply"],
  ],
};
test("Inbox's scoped native cue centers the exact parent, restores on Back, and hides a foreign parent's text", async (t) => {
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 1);
  globalThis.cancelAnimationFrame = (handle) => clearTimeout(handle);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  const history = createMemoryHistory({
    initialEntries: ["/", "/?item=child"],
    initialIndex: 1,
  });
  function Fixture({ messages }) {
    const scroller = useRef(null);
    const cue = useInboxReplyParentCue({
      channelId: "channel",
      history,
      messages,
      scope: "community/viewer/channel/root",
      scroller,
    });
    return h(
      "section",
      null,
      h(
        "div",
        { ref: scroller, "data-testid": "scroller" },
        messages.map((message) =>
          h(
            "article",
            {
              "data-message-id": message.id,
              "data-highlighted": cue.highlightId === message.id,
              key: message.id,
            },
            cue.render(message),
          ),
        ),
      ),
      cue.notice,
    );
  }
  const view = render(h(Fixture, { messages: [parent, child] }));
  const pane = view.getByTestId("scroller");
  const earlier = pane.querySelector('[data-message-id="parent"]');
  const later = pane.querySelector('[data-message-id="child"]');
  const rect = (top, height) => ({ top, bottom: top + height, height });
  pane.getBoundingClientRect = () => rect(0, 100);
  earlier.getBoundingClientRect = () => rect(100 - pane.scrollTop, 20);
  later.getBoundingClientRect = () => rect(240 - pane.scrollTop, 20);
  pane.scrollTop = 247;
  const chip = view.getByRole("button", {
    name: "Jump to parent: Paseo: Earlier reply",
  });
  const release = registerNavigationGuard(() => false);
  try {
    fireEvent.click(chip);
    assert.equal(pane.scrollTop, 247);
    assert.equal(history.canGoBack(), true);
  } finally {
    release();
  }
  try {
    chip.focus();
    fireEvent.click(chip);
    await waitFor(() => assert.equal(earlier.dataset.highlighted, "true"));
    assert.equal(pane.scrollTop, 60);
    assert.ok(view.getByTestId("send-scroll-back"));
    await act(() => history.back());
    await waitFor(() => assert.equal(pane.scrollTop, 247));
    assert.equal(document.activeElement, chip);
    assert.equal(history.location.href, "/?item=child");
    view.rerender(
      h(Fixture, {
        messages: [{ ...parent, tags: [["h", "foreign"]] }, child],
      }),
    );
    assert.equal(view.queryByRole("button", { name: /Jump to parent/ }), null);
    assert.match(
      view.getByTestId("thread-parent-stub").textContent,
      /earlier message/,
    );
    assert.doesNotMatch(
      view.getByTestId("thread-parent-stub").textContent,
      /Paseo|Earlier reply/,
    );
  } finally {
    view.unmount();
  }
});
