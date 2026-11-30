import fs from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

const shots = process.env.BUZZ_CHANNEL_PINS_SCREENSHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

const ROOT = "a".repeat(64);
const REPLY = "b".repeat(64);
const PLAIN = "c".repeat(64);

type Emit = (input: Record<string, unknown>) => { id: string };
const emit = (page: Page, input: Record<string, unknown>) =>
  page.evaluate(
    (value) =>
      (
        window as unknown as { __BUZZ_E2E_EMIT_MOCK_MESSAGE__: Emit }
      ).__BUZZ_E2E_EMIT_MOCK_MESSAGE__({ channelName: "general", ...value }),
    input,
  );
const now = () => Math.floor(Date.now() / 1000);
const pin = (page: Page, target: string, createdAt: number) =>
  emit(page, {
    kind: 40004,
    content: "pin",
    createdAt,
    pubkey: TEST_IDENTITIES.alice.pubkey,
    extraTags: [["e", target]],
  });

test.beforeEach(async ({ page }) => {
  await installMockBridge(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await expect(page.getByTestId("chat-title")).toHaveText("general");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
            channelName: "general",
          }) ?? false,
      ),
    )
    .toBe(true);
  await emit(page, {
    id: ROOT,
    content: "Offsite planning: pick a date",
    pubkey: TEST_IDENTITIES.alice.pubkey,
  });
  await emit(page, {
    id: REPLY,
    content: "Decision: March 12, rooms are held until Friday",
    parentEventId: ROOT,
    pubkey: TEST_IDENTITIES.bob.pubkey,
  });
  await emit(page, {
    id: PLAIN,
    content: "Agenda draft is in the shared folder",
  });
});

test("pin and unpin from the message menu; the menu knows the state", async ({
  page,
}) => {
  const bar = page.getByTestId("pinned-bar");
  const row = page.locator(`[data-message-id="${PLAIN}"]`);
  const item = page.getByTestId(`pin-message-${PLAIN}`);
  await row.hover();
  await row.getByTestId(`more-actions-${PLAIN}`).click();
  await expect(item).toHaveText("Pin to channel");
  await shot(page, "menu-pin");
  await item.click();
  await expect(bar).toContainText("Agenda draft");
  await row.hover();
  await row.getByTestId(`more-actions-${PLAIN}`).click();
  await expect(item).toHaveText("Unpin");
  await shot(page, "menu-unpin");
  await item.click();
  await expect(bar).toHaveCount(0);
});

test("one row with a count, newest first; expands; replies open their thread", async ({
  page,
}) => {
  const bar = page.getByTestId("pinned-bar");
  await pin(page, ROOT, now() - 300);
  await pin(page, REPLY, now() - 100);
  const row = page.locator(`[data-message-id="${PLAIN}"]`);
  await row.hover();
  await row.getByTestId(`more-actions-${PLAIN}`).click();
  await page.getByTestId(`pin-message-${PLAIN}`).click();
  const count = bar.getByRole("button", { name: "3 pins" });
  await expect(count).toBeVisible();
  await expect(bar.getByRole("listitem")).toHaveCount(0);
  await shot(page, "bar");
  await count.click();
  const items = bar.getByRole("listitem");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("Agenda draft");
  await expect(items.nth(1)).toContainText("in thread");
  await expect(items.nth(1).getByLabel("Unpin")).toHaveCount(0);
  await expect(items.nth(0).getByLabel("Unpin")).toHaveCount(1);
  await shot(page, "expanded");
  await items.nth(1).getByRole("button").first().click();
  await expect(
    page.locator(`[data-message-id="${REPLY}"]:visible`).first(),
  ).toContainText("Decision: March 12");
  await expect(items).toHaveCount(0);
  await shot(page, "thread-jump");
});
