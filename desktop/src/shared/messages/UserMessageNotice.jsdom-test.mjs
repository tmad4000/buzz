import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { toUserMessage } from "./toUserMessage.ts";
import { severityRole, UserMessageNotice } from "./UserMessageNotice.tsx";

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    cleanup: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("error and blocked messages are alerts; info and warnings are status", () => {
  assert.equal(severityRole("error"), "alert");
  assert.equal(severityRole("blocked"), "alert");
  assert.equal(severityRole("warning"), "status");
  assert.equal(severityRole("info"), "status");
});

test("a blocked notice is an alert with icon, words, next step and Details, no raw text inline", async () => {
  const raw = "relay rejected event: blocked: not a member";
  const message = toUserMessage(new Error(raw), {
    area: "send",
    vars: { channel: "design" },
  });
  let dismissed = 0;
  const { container, cleanup } = await mount(
    createElement(UserMessageNotice, {
      message,
      onDismiss: () => dismissed++,
      testId: "notice",
    }),
  );
  try {
    const notice = container.querySelector('[data-testid="notice"]');
    assert.equal(notice.getAttribute("role"), "alert");
    assert.equal(notice.dataset.messageCode, "relay.blocked.not_member");
    // Not colour-only: a severity icon plus a spoken severity word.
    assert.ok(notice.querySelector('[data-severity-icon="blocked"]'));
    assert.ok(notice.textContent.startsWith("Blocked: Message not sent"));
    assert.ok(
      notice.textContent.includes("Only members of #design can post here."),
    );
    assert.ok(notice.textContent.includes("Ask a channel admin to add you."));
    assert.ok(
      !notice.textContent.includes(raw),
      "raw text stays behind Details",
    );
    const toggle = notice.querySelector(
      '[data-testid="user-message-details-toggle"]',
    );
    assert.equal(toggle.textContent, "Details");
    const dismiss = [...notice.querySelectorAll("button")].find(
      (button) => button.textContent === "Dismiss",
    );
    await act(async () => dismiss.click());
    assert.equal(dismissed, 1);
  } finally {
    await cleanup();
  }
});

test("a warning notice is polite and omits Details when there is no raw text", async () => {
  const message = toUserMessage(undefined, { area: "generic" });
  const { container, cleanup } = await mount(
    createElement(UserMessageNotice, {
      message: { ...message, severity: "warning" },
      testId: "notice",
    }),
  );
  try {
    const notice = container.querySelector('[data-testid="notice"]');
    assert.equal(notice.getAttribute("role"), "status");
    assert.equal(
      notice.querySelector('[data-testid="user-message-details-toggle"]'),
      null,
    );
  } finally {
    await cleanup();
  }
});
