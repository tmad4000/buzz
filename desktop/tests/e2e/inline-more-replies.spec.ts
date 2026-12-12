import { expect, test, type Page } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";
import { waitForMockChannelHeadReady } from "../helpers/channelHeadReady";

const VIEWER = "deadbeef".repeat(8);
const hex = (n: number) => n.toString(16).padStart(64, "0");

async function openGeneral(page: Page) {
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
  await waitForMockChannelHeadReady(
    page,
    "general",
    "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
  );
}

/** A root with `count` direct replies; returns the root id. */
async function emitThread(page: Page, base: number, count: number) {
  const rootId = hex(base);
  await page.evaluate(
    ({ base, count, pubkey }) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing emitter");
      const id = (n: number) => n.toString(16).padStart(64, "0");
      const now = Math.floor(Date.now() / 1000) + 1;
      emit({
        channelName: "general",
        id: id(base),
        content: "A long discussion",
        pubkey,
        createdAt: now,
      });
      for (let index = 0; index < count; index++)
        emit({
          channelName: "general",
          id: id(base + 1 + index),
          content: `Long reply ${index + 1}`,
          parentEventId: id(base),
          pubkey,
          createdAt: now + index + 1,
        });
    },
    { base, count, pubkey: TEST_IDENTITIES.bob.pubkey },
  );
  await page
    .locator(
      `[data-testid="message-thread-summary"][data-thread-head-id="${rootId}"]`,
    )
    .click();
  return rootId;
}

const inline = (page: Page, rootId: string) =>
  page.locator(
    `[data-testid="inline-thread"][data-thread-head-id="${rootId}"]`,
  );

const replyReads = (page: Page, rootId: string) =>
  page.evaluate(
    (rootId) =>
      (window.__BUZZ_E2E_COMMAND_PAYLOADS__ ?? []).filter(
        (entry) =>
          entry.command === "get_thread_replies" &&
          (entry.payload as { rootEventId?: string }).rootEventId === rootId,
      ).length,
    rootId,
  );

const marker = (page: Page, id: string) =>
  page.evaluate(
    ({ pubkey, id }) =>
      JSON.parse(
        localStorage.getItem(`buzz.channel-read-state.v2:${pubkey}`) ?? "{}",
      )[`msg:${id}`] ?? null,
    { pubkey: VIEWER, id },
  );

test("inline More replies shows the hidden count before the full fetch and Enter shows all without moving visible replies", async ({
  page,
}) => {
  await installMockBridge(page);
  await openGeneral(page);
  const rootId = await emitThread(page, 7000, 55);
  const box = inline(page, rootId);
  await expect(box.getByTestId("message-row")).toHaveCount(8);
  // Only the first page (20) is loaded, yet the count comes from the total.
  await expect(box.getByTestId("inline-thread-hidden-count")).toHaveText(
    "47 more replies",
  );
  const button = box.getByTestId("inline-thread-expand-all");
  await expect(button).toHaveText("Show all 55 replies");
  await expect(button).toHaveAccessibleName(
    /^Show all 55 replies to .+, 47 more replies$/,
  );
  await expect(
    box.getByRole("button", { name: "More replies", exact: true }),
  ).toHaveCount(0);
  expect(await replyReads(page, rootId)).toBe(1);

  const first = box.getByText("Long reply 1", { exact: true });
  const eighth = box.getByText("Long reply 8", { exact: true });
  await eighth.scrollIntoViewIfNeeded();
  const before = [
    (await first.boundingBox())?.y,
    (await eighth.boundingBox())?.y,
  ];
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(box.getByTestId("message-row")).toHaveCount(55);
  await expect(box.getByText("Long reply 55", { exact: true })).toHaveCount(1);
  expect([
    (await first.boundingBox())?.y,
    (await eighth.boundingBox())?.y,
  ]).toEqual(before);
  await expect(button).toHaveText("Collapse");
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  expect(await marker(page, hex(7055))).toBeNull();

  await page.keyboard.press("Space");
  await expect(box.getByTestId("message-row")).toHaveCount(8);
  await expect(button).toHaveText("Show all 55 replies");

  // Pointer: the visible replies stay put too.
  await eighth.scrollIntoViewIfNeeded();
  const again = [
    (await first.boundingBox())?.y,
    (await eighth.boundingBox())?.y,
  ];
  await button.click();
  await expect(box.getByTestId("message-row")).toHaveCount(55);
  expect([
    (await first.boundingBox())?.y,
    (await eighth.boundingBox())?.y,
  ]).toEqual(again);
});

test("inline Show all over 200 replies loads progressively with a progress label and Collapse stops loading", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await installMockBridge(page, { threadRepliesDelayMs: 600 });
  await openGeneral(page);
  const rootId = await emitThread(page, 8000, 230);
  const box = inline(page, rootId);
  await expect(box.getByTestId("message-row")).toHaveCount(8);
  const button = box.getByTestId("inline-thread-expand-all");
  await expect(button).toHaveText("Show all 230 replies");
  await button.click();
  const progress = box.getByTestId("inline-thread-load-progress");
  await expect(progress).toHaveText(/^Loading \d+ of 230…$/);
  await expect(button).toHaveText("Collapse");

  await button.click();
  await expect(box.getByTestId("message-row")).toHaveCount(8);
  await expect(progress).toHaveCount(0);
  const stopped = await replyReads(page, rootId);
  await page.waitForTimeout(2_500);
  // At most the page already in flight completes; nothing new starts.
  expect(await replyReads(page, rootId)).toBe(stopped);

  await button.click();
  await expect(progress).toHaveText(/^Loading \d+ of 230…$/);
  await expect(box.getByTestId("message-row")).toHaveCount(230, {
    timeout: 60_000,
  });
  await expect(progress).toHaveCount(0);
  await expect(button).toHaveText("Collapse");
  expect(await marker(page, hex(8230))).toBeNull();
});

test("inline More replies on a narrow window uses the mobile preview with the same labels and remembers Show all", async ({
  page,
}) => {
  await installMockBridge(page);
  await openGeneral(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const rootId = await emitThread(page, 9500, 30);
  const box = inline(page, rootId);
  await expect(box.getByTestId("message-row")).toHaveCount(4);
  await expect(box.getByTestId("inline-thread-hidden-count")).toHaveText(
    "26 more replies",
  );
  await box.getByRole("button", { name: /^Show all 30 replies\b/ }).click();
  await expect(box.getByTestId("message-row")).toHaveCount(30);
  // Leave the channel and come back: the thread stays fully expanded.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTestId("channel-random").click();
  await page.getByTestId("channel-general").click();
  await expect(inline(page, rootId).getByTestId("message-row")).toHaveCount(30);
});
