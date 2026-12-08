import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QuickLine } from "./QuickLine.tsx";
const signer = "a".repeat(64);
const community = "11111111-1111-4111-8111-111111111111";
const base = {
  scope: "one",
  communityId: community,
  viewer: signer,
  destinations: {
    paseo: { channelId: "dm", available: true },
    feedback: { channelId: "feedback", available: true },
  },
  captureContext: () => ({
    view: "channel",
    version: "test",
    selectedText: "PRIVATE SOURCE",
    channelId: community,
  }),
  mayShareSource: () => false,
  openThread: async () => true,
};
async function mount(extra = {}) {
  localStorage.clear();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const props = { ...base, send: async () => ({ id: signer }), ...extra };
  await act(async () => root.render(React.createElement(QuickLine, props)));
  await act(async () =>
    host.querySelector('[data-testid="quick-line-trigger"]').click(),
  );
  const input = document.querySelector(
    'textarea[aria-label="QuickLine message"]',
  );
  assert.ok(input);
  return {
    host,
    root,
    input,
    async close() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
async function type(input, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}
const submit = () => document.querySelector('form[aria-label="QuickLine"]');
test("opening never publishes; Tab switches default context, and private source is withheld", async () => {
  let sends = 0;
  const fixture = await mount({
    send: async () => {
      sends++;
      return { id: signer };
    },
  });
  try {
    assert.equal(sends, 0);
    const checkbox = () =>
      document.querySelector('form input[type="checkbox"]');
    assert.equal(checkbox().checked, false);
    await act(async () =>
      fixture.input.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    assert.equal(checkbox().checked, true);
    assert.doesNotMatch(submit().textContent, /PRIVATE SOURCE/);
    assert.match(
      submit().textContent,
      /Channel details and selected text stay private/,
    );
    const composing = new window.KeyboardEvent("keydown", {
      key: "Tab",
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => fixture.input.dispatchEvent(composing));
    assert.equal(composing.defaultPrevented, false);
    assert.equal(sends, 0);
  } finally {
    await fixture.close();
  }
});
test("double submit stays single-flight and only acknowledged sends clear the draft", async () => {
  let resolve;
  let sends = 0;
  const fixture = await mount({
    send: () => {
      sends++;
      return new Promise((done) => {
        resolve = done;
      });
    },
  });
  try {
    await type(fixture.input, "one explicit message");
    await act(async () => {
      submit().dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
      submit().dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    assert.equal(sends, 1);
    assert.equal(fixture.input.value, "one explicit message");
    assert.equal(fixture.input.disabled, true);
    await act(async () => resolve({ id: signer }));
    assert.equal(fixture.input.value, "");
    assert.match(
      document.querySelector('[aria-label="Recent QuickLine sends"]')
        .textContent,
      /Sent · Open thread/,
    );
  } finally {
    await fixture.close();
  }
});
test("uncertain send preserves text and prevents automatic/double replay", async () => {
  let sends = 0;
  const fixture = await mount({
    send: async () => {
      sends++;
      throw Error("lost ACK");
    },
  });
  try {
    await type(fixture.input, "keep this text");
    await act(async () =>
      submit().dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(fixture.input.value, "keep this text");
    assert.equal(sends, 1);
    assert.match(
      document.querySelector('[role="alert"]').textContent,
      /not confirmed/,
    );
    await act(async () =>
      submit().dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(sends, 1);
  } finally {
    await fixture.close();
  }
});

test("uncertain destination stays captured when the chip changes before checking the thread", async () => {
  const visits = [];
  const fixture = await mount({
    send: async () => {
      throw Error("lost ACK");
    },
    openThread: async (channel) => {
      visits.push(channel);
      return true;
    },
  });
  try {
    await type(fixture.input, "keep the original uncertain send");
    await act(async () =>
      submit().dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    await act(async () =>
      document.querySelector('[aria-label^="Destination:"]').click(),
    );
    assert.match(
      document.querySelector('[aria-label^="Destination:"]').textContent,
      /feedback/,
    );
    await act(async () =>
      [...submit().querySelectorAll("button")]
        .find((button) => button.textContent === "Check destination thread")
        .click(),
    );
    assert.deepEqual(visits, ["dm"]);
    assert.equal(fixture.input.value, "keep the original uncertain send");
  } finally {
    await fixture.close();
  }
});
test("a single offered destination hides switching and ignores a saved other choice", async () => {
  const { preferenceKey } = await import("./model.ts");
  const sent = [];
  localStorage.clear();
  localStorage.setItem(preferenceKey(community, signer), "feedback");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const props = {
    ...base,
    offered: ["paseo"],
    send: async (destination) => {
      sent.push(destination);
      return { id: signer };
    },
  };
  await act(async () => root.render(React.createElement(QuickLine, props)));
  await act(async () =>
    host.querySelector('[data-testid="quick-line-trigger"]').click(),
  );
  try {
    const input = document.querySelector(
      'textarea[aria-label="QuickLine message"]',
    );
    assert.equal(
      document.querySelector('[aria-label$="Switch destination"]'),
      null,
    );
    assert.equal(
      document.querySelector('[data-testid="quick-line-destination"]')
        .textContent,
      "Paseo P2",
    );
    assert.doesNotMatch(submit().textContent, /Tab switches destination/);
    const tab = new window.KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => input.dispatchEvent(tab));
    assert.equal(tab.defaultPrevented, false);
    await type(input, "hello P2");
    await act(async () =>
      submit().dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.deepEqual(sent, ["paseo"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
