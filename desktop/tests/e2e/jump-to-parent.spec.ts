import { expect, type Page, test } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

// 12.0 jump to parent (Buzz baf7be63): from a reply deep in a long thread, the
// quote / "replying to" reference scrolls to the message it answers and
// highlights it, even when that message is not loaded yet.

const row = (page: Page, id: string) =>
  page
    .getByTestId("message-timeline")
    .locator(`[data-testid="message-row"][data-message-id="${id}"]`);
const order = (page: Page) =>
  page.getByRole("combobox", { name: "Order", exact: true });

test("Timeline quote loads older pages until the original arrives, then jumps and highlights it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installMockBridge(page);
  await page.goto("/");
  await page.waitForFunction(
    () => typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function",
  );
  const original = "b1".repeat(32);
  const answer = "b2".repeat(32);
  // Stored before the channel opens: the original sits ~300 rows (six
  // 50-row pages) behind the newest window.
  await page.evaluate(
    ({ original, answer, alice, bob }) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing mock emitter");
      let createdAt = Math.floor(Date.now() / 1000) - 4_000;
      emit({
        channelName: "general",
        id: original,
        content: "The deep original we answer later",
        pubkey: bob,
        createdAt: createdAt++,
      });
      for (let i = 0; i < 300; i++)
        emit({
          channelName: "general",
          content: `Filler update ${i}`,
          pubkey: bob,
          createdAt: createdAt++,
        });
      // A depth-1 reply also sent to the channel: it is a row of the newest
      // window although its original is far behind (non-broadcast replies
      // only appear with their loaded root's subtree).
      emit({
        channelName: "general",
        id: answer,
        parentEventId: original,
        content: "Answering the deep original",
        pubkey: alice,
        extraTags: [["broadcast", "1"]],
        createdAt: createdAt++,
      });
    },
    {
      original,
      answer,
      alice: TEST_IDENTITIES.alice.pubkey,
      bob: TEST_IDENTITIES.bob.pubkey,
    },
  );
  await page.getByTestId("channel-general").click();
  await order(page).selectOption("timeline");
  await expect(row(page, answer)).toBeVisible({ timeout: 20_000 });
  // Precondition: the original is not loaded yet.
  await expect(row(page, original)).toHaveCount(0);
  // The answer's quote (the only reply quote in this channel).
  const quote = page.getByTestId("timeline-reply-quote");
  await expect(quote).toHaveCount(1);
  await quote.click();
  await expect(row(page, original)).toBeInViewport({ timeout: 20_000 });
  await expect(row(page, original)).toHaveClass(/route-target-highlight/);
  // It stayed in the Timeline: no thread was opened instead.
  await expect(order(page)).toHaveValue("timeline");
  await expect(page.getByTestId("message-thread-panel")).toHaveCount(0);
});

test("a reply whose parent is not loaded inline jumps from its 'reply to earlier message' stub to the highlighted parent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
          channelName: "general",
        }),
      ),
    )
    .toBe(true);
  const ids = {
    root: "c1".repeat(32),
    parent: "c2".repeat(32),
    child: "c3".repeat(32),
    other: "c4".repeat(32),
    otherChild: "c5".repeat(32),
  };
  // The inline thread's bounded read (limit 20) has not loaded the parent,
  // as for a reply whose parent sits in an unloaded part of a long thread.
  // The thread panel's full read (limit 200) still returns it.
  await page.evaluate((parent) => {
    const w = window as typeof window & {
      __TAURI_INTERNALS__: {
        invoke: (
          command: string,
          payload: unknown,
          options: unknown,
        ) => Promise<unknown>;
      };
    };
    const invoke = w.__TAURI_INTERNALS__.invoke.bind(w.__TAURI_INTERNALS__);
    w.__TAURI_INTERNALS__.invoke = async (command, payload, options) => {
      const result = await invoke(command, payload, options);
      if (
        command !== "get_thread_replies" ||
        (payload as { limit?: number | null }).limit !== 20
      )
        return result;
      const page = result as { events: { id: string }[] };
      return {
        ...page,
        events: page.events.filter((event) => event.id !== parent),
      };
    };
  }, ids.parent);
  await page.evaluate(
    ({ ids, pubkey }) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing mock emitter");
      let createdAt = Math.floor(Date.now() / 1000) + 10;
      const send = (id: string, content: string, parentEventId?: string) =>
        emit({
          channelName: "general",
          id,
          content,
          parentEventId,
          pubkey,
          createdAt: createdAt++,
        });
      send(ids.root, "Release thread root");
      send(ids.parent, "The parent this reply answers", ids.root);
      send(ids.other, "A sibling branch", ids.root);
      send(ids.otherChild, "Under the sibling", ids.other);
      send(ids.child, "Answering the unloaded parent", ids.parent);
    },
    { ids, pubkey: TEST_IDENTITIES.bob.pubkey },
  );
  const summary = page.locator(
    `[data-testid="message-thread-summary"][data-thread-head-id="${ids.root}"]`,
  );
  await expect(summary).toBeVisible({ timeout: 20_000 });
  if ((await summary.getAttribute("aria-expanded")) !== "true")
    await summary.click();
  const inline = page.locator(
    `[data-testid="inline-thread"][data-thread-head-id="${ids.root}"]`,
  );
  await expect(inline).toContainText("Under the sibling");
  // Flat order lists every reply of the thread, so the child shows without
  // its parent.
  await inline
    .getByRole("combobox", { name: /^Order of replies to / })
    .selectOption("flat");
  await expect(inline).toContainText("Answering the unloaded parent");
  // Preconditions: the parent is not rendered and the child shows the stub.
  await expect(page.locator(`[data-message-id="${ids.parent}"]`)).toHaveCount(
    0,
  );
  const stub = inline.getByTestId("thread-parent-stub");
  await expect(stub).toHaveCount(1);
  await expect(stub).toHaveText("reply to earlier message");
  await stub.click();
  const panel = page.getByTestId("message-thread-panel");
  const target = panel.locator(`[data-message-id="${ids.parent}"]`);
  await expect(target).toBeInViewport({ timeout: 20_000 });
  await expect(target).toHaveClass(/route-target-highlight/);
});
