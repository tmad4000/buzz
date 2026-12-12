import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OutboxContext } from "./OutboxProvider.tsx";
import {
  OUTBOX_ROW_EXIT_MS,
  OutboxRows,
  outboxRowLabel,
  outboxRowPresentation,
} from "./OutboxRows.tsx";
import { outboxStorage } from "./storage.ts";

function record(overrides = {}) {
  return {
    id: "row-1",
    sequence: 1,
    revision: 1,
    intendedAt: 0,
    message: {
      channelId: "channel",
      parentEventId: null,
      rootEventId: null,
      content: "First line of the note\nSecond line stays in the card",
      mentionPubkeys: [],
      tags: [],
      relayUrl: "https://relay.example",
      signerPubkey: "a".repeat(64),
    },
    attachments: [],
    state: "sending",
    attempts: 0,
    nextAttemptAt: 0,
    ...overrides,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient();
  const render = (rows, props = {}) =>
    act(() =>
      root.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            OutboxContext.Provider,
            { value: { enabled: true, rows } },
            createElement(OutboxRows, {
              channelId: "channel",
              rootId: null,
              ...props,
            }),
          ),
        ),
      ),
    );
  const cleanup = async () => {
    await act(() => root.unmount());
    container.remove();
  };
  return { container, render, cleanup };
}

const article = (container) =>
  container.querySelector('article[aria-label="Queued message"]');

test("presentation: in-flight is slim, refused or uncertain is a card, accepted hides", () => {
  assert.equal(outboxRowPresentation(record()), "slim");
  assert.equal(outboxRowPresentation(record({ state: "waiting" })), "slim");
  assert.equal(
    outboxRowPresentation(record({ state: "waiting", error: "Timed out" })),
    "slim",
  );
  assert.equal(outboxRowPresentation(record({ state: "failed" })), "card");
  assert.equal(
    outboxRowPresentation(
      record({ state: "waiting", deliveryUncertain: true, error: "x" }),
    ),
    "card",
  );
  // The first publication marks uncertainty before it is sent; stay slim.
  assert.equal(
    outboxRowPresentation(record({ deliveryUncertain: true })),
    "slim",
  );
  // Re-confirming an uncertain send keeps the card instead of flickering.
  assert.equal(
    outboxRowPresentation(record({ deliveryUncertain: true, error: "x" })),
    "card",
  );
  assert.equal(outboxRowPresentation(record({ state: "editing" })), "card");
  assert.equal(outboxRowPresentation(record({ accepted: true })), "hidden");
  assert.equal(
    outboxRowPresentation(
      record({ accepted: true, state: "waiting", error: "Agent offline" }),
    ),
    "slim",
  );
});

test("a sending message is one slim line, and accepting it fades out before its slot drops in one step", async () => {
  const { container, render, cleanup } = await mount();
  try {
    const row = record();
    await render([row]);
    const slim = article(container);
    assert.ok(slim, "slim row renders as the queued message article");
    assert.equal(slim.dataset.outboxId, "row-1");
    assert.equal(slim.dataset.outboxPresentation, "slim");
    const status = slim.querySelector('[role="status"]');
    assert.equal(status.textContent, "Sending…");
    assert.equal(status.getAttribute("aria-live"), null, "status stays polite");
    const toggle = slim.querySelector("button");
    assert.equal(toggle.textContent, "First line of the note");
    assert.equal(
      toggle.getAttribute("aria-label"),
      "Show queued message: First line of the note",
    );
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.ok(!slim.textContent.includes("Second line"));
    for (const name of ["Retry", "Edit", "Delete"])
      assert.ok(
        ![...slim.querySelectorAll("button")].some(
          (button) => button.textContent === name,
        ),
        `${name} is not offered while sending`,
      );

    // Accepted: the article is gone at once; its slot fades in place (same
    // height: never animate the overlay height), then unmounts in one step.
    await render([{ ...row, accepted: true }]);
    assert.equal(article(container), null);
    const slot = container.querySelector('[data-outbox-slot="leaving"]');
    assert.ok(slot, "the departing slot stays mounted while it fades");
    assert.match(slot.className, /opacity-0/);
    assert.match(slot.className, /pointer-events-none/);
    assert.doesNotMatch(slot.className, /grid-rows|max-h-0|h-0/);
    assert.match(
      slot.firstElementChild.className,
      /\bh-6\b/,
      "the fading line keeps the slim row's exact height",
    );
    assert.match(slot.className, /motion-reduce:transition-none/);
    assert.equal(slot.querySelector("[aria-hidden='true']") !== null, true);
    await act(() => sleep(OUTBOX_ROW_EXIT_MS + 40));
    assert.equal(container.querySelector("section"), null);
  } finally {
    await cleanup();
  }
});

test("reduced motion removes an accepted row immediately", async () => {
  const previous = window.matchMedia;
  window.matchMedia = (query) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  const { container, render, cleanup } = await mount();
  try {
    await render([record()]);
    assert.ok(article(container));
    await render([]);
    assert.equal(container.querySelector("section"), null);
  } finally {
    window.matchMedia = previous;
    await cleanup();
  }
});

test("upload progress shows in the slim row", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([
      record({
        message: { ...record().message, content: "" },
        attachments: [
          { bytes: new Blob(["x"]), name: "photo.png", spoilered: false },
        ],
      }),
    ]);
    const slim = article(container);
    const progress = slim.querySelector('[role="progressbar"]');
    assert.ok(progress);
    assert.equal(progress.getAttribute("aria-label"), "Uploading attachments");
    assert.equal(progress.getAttribute("aria-valuenow"), "0");
    assert.equal(slim.querySelector("button").textContent, "photo.png");
  } finally {
    await cleanup();
  }
});

test("a will-retry send keeps the stuck-send reason visible in the slim row", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([
      record({
        state: "waiting",
        error: "Waiting for this community's account to be available.",
      }),
    ]);
    const slim = article(container);
    assert.equal(slim.dataset.outboxPresentation, "slim");
    // The reason is part of the polite live region, not only a tooltip.
    assert.equal(
      slim.querySelector('[role="status"]').textContent,
      "Not sent yet · will retryThis community's account isn't available yet. Buzz sends it once the account is ready.",
    );
  } finally {
    await cleanup();
  }
});

test("a refused send expands to the full card with its reason and a same-id Retry", async () => {
  const original = { ...outboxStorage };
  let stored = [];
  const puts = [];
  outboxStorage.all = async () => structuredClone(stored);
  outboxStorage.put = async (row) => {
    puts.push(structuredClone(row));
    stored = stored.map((current) => (current.id === row.id ? row : current));
  };
  const { container, render, cleanup } = await mount();
  try {
    const failed = record({
      state: "failed",
      attempts: 1,
      error: "Routing test: committed rejection",
    });
    stored = [structuredClone(failed)];
    await render([failed]);
    const card = article(container);
    assert.equal(card.dataset.outboxPresentation, "card");
    assert.equal(card.dataset.outboxId, "row-1");
    assert.ok(card.textContent.includes("Second line stays in the card"));
    const status = card.querySelector('[role="status"]');
    assert.ok(status.textContent.includes("Not sent"));
    // Unclassified raw text is never inline: the catalogue reason and next
    // step are, and the raw text sits behind Details.
    assert.ok(status.textContent.includes("Buzz couldn't finish this."));
    assert.ok(!card.textContent.includes("Routing test: committed rejection"));
    assert.ok(
      card.querySelector('[data-testid="user-message-details-toggle"]'),
    );
    const buttons = [...card.querySelectorAll("button")].map(
      (button) => button.textContent,
    );
    assert.deepEqual(buttons, ["Details", "Retry", "Edit", "Delete"]);
    const retry = [...card.querySelectorAll("button")].find(
      (button) => button.textContent === "Retry",
    );
    retry.focus();
    await act(async () => {
      retry.click();
      await sleep(0);
    });
    assert.equal(puts.length, 1);
    assert.equal(puts[0].id, "row-1", "Retry keeps the durable identity");
    assert.equal(puts[0].state, "waiting");

    // The worker picks it up again: it returns to one line, keeping focus.
    await render([{ ...failed, state: "sending" }]);
    const slim = article(container);
    assert.equal(slim, card, "the same article persists across presentations");
    assert.equal(slim.dataset.outboxPresentation, "slim");
    assert.equal(document.activeElement, slim.querySelector("button"));
  } finally {
    Object.assign(outboxStorage, original);
    await cleanup();
  }
});

test("delivery-uncertain sends show the card and do not allow editing", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([
      record({ state: "waiting", deliveryUncertain: true, error: "Timed out" }),
    ]);
    const card = article(container);
    assert.equal(card.dataset.outboxPresentation, "card");
    assert.ok(card.textContent.includes("Delivery not confirmed · will retry"));
    const edit = [...card.querySelectorAll("button")].find(
      (button) => button.textContent === "Edit",
    );
    assert.equal(edit.disabled, true);
    assert.equal(
      [...card.querySelectorAll("button")].some(
        (button) => button.textContent === "Hide",
      ),
      false,
      "a card that needs a decision cannot be hidden",
    );
  } finally {
    await cleanup();
  }
});

test("clicking or pressing the slim row expands it, and Hide returns focus to the line", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([record({ state: "waiting" })]);
    let row = article(container);
    const toggle = row.querySelector("button");
    toggle.focus();
    // Keyboard activation of a native button dispatches click.
    await act(() => toggle.click());
    row = article(container);
    assert.equal(row.dataset.outboxPresentation, "card");
    assert.ok(row.textContent.includes("Second line stays in the card"));
    const hide = [...row.querySelectorAll("button")].find(
      (button) => button.textContent === "Hide",
    );
    assert.ok(hide);
    assert.equal(hide.getAttribute("aria-expanded"), null);
    assert.equal(document.activeElement, hide, "focus moves into the card");
    await act(() => hide.click());
    row = article(container);
    assert.equal(row.dataset.outboxPresentation, "slim");
    assert.equal(document.activeElement, row.querySelector("button"));

    // A pointer click anywhere on the line (here, the status) expands too.
    await act(() =>
      row
        .querySelector('[role="status"]')
        .dispatchEvent(new window.MouseEvent("click", { bubbles: true })),
    );
    assert.equal(article(container).dataset.outboxPresentation, "card");
  } finally {
    await cleanup();
  }
});

test("several pending sends stack slim in sequence order under a height cap", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([
      record({
        id: "b",
        sequence: 2,
        message: { ...record().message, content: "Two" },
      }),
      record({
        id: "a",
        sequence: 1,
        message: { ...record().message, content: "One" },
      }),
      record({
        id: "c",
        sequence: 3,
        message: { ...record().message, content: "Three" },
      }),
      record({
        id: "elsewhere",
        sequence: 4,
        message: { ...record().message, channelId: "other" },
      }),
    ]);
    const section = container.querySelector("section");
    assert.match(section.className, /max-h-\[5\.25rem\]/);
    assert.match(section.className, /overflow-y-auto/);
    const ids = [...container.querySelectorAll("article")].map(
      (node) => node.dataset.outboxId,
    );
    assert.deepEqual(ids, ["a", "b", "c"]);
    for (const node of container.querySelectorAll("article"))
      assert.equal(node.dataset.outboxPresentation, "slim");
    // Opening one line gives the stack room for the card.
    await act(() => container.querySelector("article button").click());
    assert.match(container.querySelector("section").className, /max-h-64/);
    assert.equal(
      container.querySelector("article").dataset.outboxPresentation,
      "card",
    );
  } finally {
    await cleanup();
  }
});

test("one status node survives sending -> refused, so the refusal is announced", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([record()]);
    const status = article(container).querySelector('[role="status"]');
    await render([record({ state: "failed", error: "blocked: policy" })]);
    const card = article(container);
    assert.equal(card.dataset.outboxPresentation, "card");
    assert.equal(card.querySelectorAll('[role="status"]').length, 1);
    assert.equal(card.querySelector('[role="status"]'), status);
    assert.equal(
      status.textContent,
      "Not sentThe community blocked this action. Ask a community admin.",
    );
  } finally {
    await cleanup();
  }
});

test("a background presentation change never takes focus", async () => {
  const { container, render, cleanup } = await mount();
  const outside = document.createElement("button");
  document.body.append(outside);
  try {
    await render([record({ state: "failed", error: "x" })]);
    const retry = article(container).querySelector("button");
    // The user visits the card, then leaves to the page (relatedTarget null).
    retry.focus();
    retry.blur();
    assert.equal(document.activeElement, document.body);
    await render([record({ state: "sending", error: "x" })]);
    assert.equal(document.activeElement, document.body);
    outside.focus();
    await render([record({ state: "failed", error: "y" })]);
    assert.equal(document.activeElement, outside);
  } finally {
    outside.remove();
    await cleanup();
  }
});

test("a removed card leaves at once; only a slim line fades", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([record({ state: "failed", error: "x" })]);
    await render([]);
    assert.equal(container.querySelector("section"), null);
  } finally {
    await cleanup();
  }
});

test("switching conversation drops leaving rows instead of animating them", async () => {
  const { container, render, cleanup } = await mount();
  try {
    await render([record()]);
    await render([record()], { channelId: "other" });
    assert.equal(container.querySelector("section"), null);
  } finally {
    await cleanup();
  }
});

test("labels cover every state truthfully", () => {
  const label = (overrides, offline = false) =>
    outboxRowLabel(record(overrides), offline);
  assert.equal(label({ state: "waiting" }), "Waiting to send…");
  assert.equal(label({ state: "waiting" }, true), "Will send when online");
  assert.equal(
    label({ state: "waiting", error: "x" }),
    "Not sent yet · will retry",
  );
  assert.equal(
    label({ state: "waiting", error: "x", deliveryUncertain: true }),
    "Delivery not confirmed · will retry",
  );
  assert.equal(label({ state: "sending" }), "Sending…");
  assert.equal(label({ state: "failed" }), "Not sent");
  assert.equal(
    label({ state: "failed", deliveryUncertain: true }),
    "Delivery not confirmed",
  );
  assert.equal(label({ state: "editing" }), "Editing · not sent");
  assert.equal(
    label({ accepted: true, error: "x" }),
    "Sent · Agent start pending",
  );
});
