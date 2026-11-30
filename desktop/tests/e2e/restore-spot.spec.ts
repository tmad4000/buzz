import { expect, type Page, test } from "@playwright/test";

import { installMockBridge } from "../helpers/bridge";
import { waitForMockChannelHeadReady } from "../helpers/channelHeadReady";

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => console.log(`pageerror: ${error.message}`));
});

const DEEP_HISTORY_ID = "feedf00d-0000-4000-8000-000000000007";
const GENERAL_ID = "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50";
const MAIN_DRAFT = "unsent channel draft survives relaunch";
const THREAD_DRAFT = "unsent thread draft survives relaunch";

async function readAnchor(page: Page) {
  return page.getByTestId("message-timeline").evaluate((container) => {
    const top = container.getBoundingClientRect().top;
    const row = [
      ...container.querySelectorAll<HTMLElement>("[data-message-id]"),
    ].find((node) => node.getBoundingClientRect().bottom > top);
    return {
      id: row?.dataset.messageId ?? null,
      offset: row ? Math.round(row.getBoundingClientRect().top - top) : null,
    };
  });
}

async function threadPanelWidth(page: Page) {
  return page
    .getByTestId("message-thread-panel")
    .evaluate((panel) => Math.round(panel.getBoundingClientRect().width));
}

function readState(page: Page) {
  return page.evaluate(() =>
    Object.fromEntries(
      Object.entries(window.localStorage).filter(([key]) =>
        key.startsWith("buzz.channel-read-state"),
      ),
    ),
  );
}

async function expectSpot(
  page: Page,
  expected: {
    anchor: { id: string | null; offset: number | null };
    rootId: string;
    width: number;
  },
) {
  await expect(page.getByTestId("chat-title")).toHaveText("deep-history", {
    timeout: 15_000,
  });
  await expect(page).toHaveURL(
    new RegExp(`#/channels/${DEEP_HISTORY_ID}\\?.*thread=${expected.rootId}`),
  );
  const threadPanel = page.getByTestId("message-thread-panel");
  await expect(threadPanel).toBeVisible();
  await expect(threadPanel.getByTestId("message-input")).toContainText(
    THREAD_DRAFT,
  );
  await expect(
    page.getByTestId("channel-drop-zone").getByTestId("message-input").first(),
  ).toContainText(MAIN_DRAFT);
  await expect.poll(() => threadPanelWidth(page)).toBe(expected.width);
  await expect
    .poll(async () => (await readAnchor(page)).id, { timeout: 10_000 })
    .toBe(expected.anchor.id);
  const landed = await readAnchor(page);
  // Same message; the row offset may settle a few pixels after late layout.
  expect(
    Math.abs((landed.offset ?? 0) - (expected.anchor.offset ?? 0)),
  ).toBeLessThanOrEqual(24);
  // Never silently parked at the newest message.
  await expect(page.getByTestId("message-scroll-to-latest")).toBeVisible();
}

test("relaunch restores channel, thread, reading anchor, pane width and drafts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await installMockBridge(page);
  await page.goto("/");
  await page.waitForFunction(
    () => typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function",
  );
  await page.getByTestId("channel-deep-history").click();
  await waitForMockChannelHeadReady(page, "deep-history", DEEP_HISTORY_ID);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  const timeline = page.getByTestId("message-timeline");
  await expect(timeline.locator("[data-message-id]").first()).toBeVisible();

  const mainInput = page
    .getByTestId("channel-drop-zone")
    .getByTestId("message-input")
    .first();
  await mainInput.click();
  await page.keyboard.type(MAIN_DRAFT);

  await timeline.evaluate((element) => {
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
    element.scrollTop = Math.max(500, element.scrollHeight / 2);
    element.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  await expect(page.getByTestId("message-scroll-to-latest")).toBeVisible();

  // A row comfortably inside the viewport (the top one sits under the header).
  const rootId = await timeline.evaluate((container) => {
    const bounds = container.getBoundingClientRect();
    const middle = bounds.top + bounds.height / 2;
    return (
      [...container.querySelectorAll<HTMLElement>("[data-message-id]")].find(
        (node) => node.getBoundingClientRect().bottom > middle,
      )?.dataset.messageId ?? null
    );
  });
  expect(rootId).toMatch(/^mock-deep-history-/);
  const rootRow = timeline.locator(`[data-message-id="${rootId}"]`).first();
  await rootRow.hover();
  await rootRow.getByRole("button", { name: "Reply" }).click();
  const threadPanel = page.getByTestId("message-thread-panel");
  await expect(threadPanel).toBeVisible();
  await threadPanel.getByTestId("message-input").click();
  await page.keyboard.type(THREAD_DRAFT);

  const handle = threadPanel.getByTestId("right-auxiliary-pane-resize-handle");
  const box = await handle.boundingBox();
  if (!box) throw new Error("resize handle not laid out");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 140, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  const width = await threadPanelWidth(page);
  expect(width).toBeGreaterThan(420);

  // Settle the anchor after the layout change, as a reader would.
  await timeline.evaluate((element) => {
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
    element.scrollTop -= 37;
    element.dispatchEvent(new Event("scroll", { bubbles: true }));
  });
  await page.waitForTimeout(900);
  const anchor = await readAnchor(page);
  expect(anchor.id).not.toBeNull();
  const readBefore = await readState(page);

  // 1) Reload keeps the hash route; the anchor, width and drafts come back.
  await page.reload();
  await expectSpot(page, { anchor, rootId: rootId as string, width });

  // 2) A relaunch/update starts at the bare app URL (no hash): the remembered
  //    channel + thread are restored before the anchor.
  await page.goto("/?relaunch=1");
  await expectSpot(page, { anchor, rootId: rootId as string, width });

  // Opening, restoring and scrolling marked nothing read.
  expect(await readState(page)).toEqual(readBefore);
});

test("a deep link or notification tap on launch wins over the remembered spot", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-deep-history").click();
  await expect(page.getByTestId("chat-title")).toHaveText("deep-history");
  await page.waitForTimeout(300);

  // Relaunch with a queued OS deep link to #general (the same native queue a
  // notification activation uses).
  await installMockBridge(page, {
    pendingNavigationDeepLinks: [
      { id: "restore-spot-link", kind: "channel", channelId: GENERAL_ID },
    ],
  });
  await page.goto("/?relaunch=2");
  await expect(page.getByTestId("chat-title")).toHaveText("general");
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId("chat-title")).toHaveText("general");
  await expect(page).toHaveURL(new RegExp(`#/channels/${GENERAL_ID}$`));

  // An explicit hash route on launch is kept too.
  await installMockBridge(page);
  await page.goto(`/?relaunch=3#/channels/${GENERAL_ID}`);
  await expect(page.getByTestId("chat-title")).toHaveText("general");
  await page.waitForTimeout(1_000);
  await expect(page.getByTestId("chat-title")).toHaveText("general");
});
