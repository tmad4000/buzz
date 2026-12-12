import { expect, type Page, test } from "@playwright/test";

import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

const MOCK_PUBKEY = "deadbeef".repeat(8);
const PINS_KEY = `buzz.sidebarThreads.v1:${encodeURIComponent("ws://localhost:3000")}:${encodeURIComponent(MOCK_PUBKEY)}`;
const GENERAL_ID = "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50";
const ROOT = "d".repeat(64);
const OTHER = "e".repeat(64);
const reply = (n: number) =>
  `${"f".repeat(60)}${n.toString(16).padStart(4, "0")}`;

type Emit = (input: Record<string, unknown>) => { id: string };
const emit = (page: Page, input: Record<string, unknown>) =>
  page.evaluate(
    (value) =>
      (
        window as unknown as { __BUZZ_E2E_EMIT_MOCK_MESSAGE__: Emit }
      ).__BUZZ_E2E_EMIT_MOCK_MESSAGE__({ channelName: "general", ...value }),
    input,
  );

async function seedPins(page: Page, pins: unknown[]) {
  await page.addInitScript(
    ({ key, value }) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
    },
    { key: PINS_KEY, value: JSON.stringify(pins) },
  );
}

/** Open #general once its live subscription is up, then add the test threads. */
async function openGeneralWithThreads(page: Page, replies: number) {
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
    content: "Offsite planning\nPick a date",
    pubkey: TEST_IDENTITIES.alice.pubkey,
  });
  for (let n = 1; n <= replies; n += 1)
    await emit(page, {
      id: reply(n),
      content: `Reply ${n}`,
      parentEventId: ROOT,
      pubkey: TEST_IDENTITIES.bob.pubkey,
    });
  await emit(page, {
    id: OTHER,
    content: "Budget review",
    pubkey: TEST_IDENTITIES.alice.pubkey,
  });
  await expect(
    page.locator(`[data-message-id="${ROOT}"]`).first(),
  ).toBeVisible();
}

const list = (page: Page) => page.getByTestId("pinned-threads-list");
const entry = (page: Page, id: string) =>
  page.locator(`button[data-thread-pin-id="${id}"]`);
const openThreadUrl = new RegExp(`/channels/${GENERAL_ID}\\?thread=${ROOT}`);

test("pin from the thread root's More menu; entry opens the full thread and persists", async ({
  page,
}) => {
  await openGeneralWithThreads(page, 2);

  const row = page.locator(`[data-message-id="${ROOT}"]`).first();
  await row.hover();
  await row.getByTestId(`more-actions-${ROOT}`).click();
  const item = page.getByTestId(`sidebar-thread-pin-${ROOT}`);
  await expect(item).toHaveText("Pin thread to sidebar");
  await item.click();
  await expect(entry(page, ROOT)).toContainText("Offsite planning");
  await expect(entry(page, ROOT)).toContainText("#general");

  // Pointer: opens the existing full-thread view in its channel.
  await page.getByTestId("channel-random").click();
  await entry(page, ROOT).click();
  await expect(page).toHaveURL(openThreadUrl);
  await expect(page.getByTestId("thread-sidebar-pin-toggle")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(entry(page, ROOT)).toHaveAttribute("aria-current", "page");

  // Persists across a restart (local storage).
  await page.reload();
  await expect(entry(page, ROOT)).toContainText("Offsite planning");
});

test("hotkey and header toggle pin the open thread", async ({ page }) => {
  await openGeneralWithThreads(page, 1);
  await page.evaluate(
    ({ channel, root }) => {
      window.location.hash = `#/channels/${channel}?thread=${root}`;
    },
    { channel: GENERAL_ID, root: ROOT },
  );
  const toggle = page.getByTestId("thread-sidebar-pin-toggle");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toHaveAccessibleName("Pin thread to sidebar");

  await page.keyboard.press("ControlOrMeta+Shift+P");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(entry(page, ROOT)).toBeVisible();

  // Pointer toggles it back off; the section disappears with its last entry.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(list(page)).toHaveCount(0);

  // Keyboard on the header toggle (Space) pins again.
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(entry(page, ROOT)).toBeVisible();
});

test("unread count from thread summaries; viewing clears only the pin's own count", async ({
  page,
}) => {
  await seedPins(page, [
    {
      id: ROOT,
      channelId: GENERAL_ID,
      title: "Offsite planning",
      seen: 0,
      known: 0,
    },
  ]);
  // The relay pushes a thread summary (kind 39005) after every reply.
  await installMockBridge(page, { liveThreadSummaries: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await page.getByTestId("channel-random").click();
  await expect(page.getByTestId("chat-title")).toHaveText("random");
  // The sidebar holds its own summary subscription for the pinned channel,
  // so the count arrives without opening #general.
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
              channelName: "general",
              kind: 39005,
            }) ?? false,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
  await emit(page, {
    id: ROOT,
    content: "Offsite planning\nPick a date",
    pubkey: TEST_IDENTITIES.alice.pubkey,
  });
  for (let n = 1; n <= 3; n += 1)
    await emit(page, {
      id: reply(n),
      content: `Reply ${n}`,
      parentEventId: ROOT,
      pubkey: TEST_IDENTITIES.bob.pubkey,
    });
  const badge = page.getByTestId(`pinned-thread-unread-${ROOT}`);
  await expect(badge).toHaveText("3", { timeout: 15_000 });
  await expect(entry(page, ROOT)).toHaveAccessibleDescription("3 new replies");
  await expect(page.getByTestId("chat-title")).toHaveText("random");

  // Keyboard: Enter opens the thread; the pin's own count clears.
  await entry(page, ROOT).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(openThreadUrl);
  await expect(badge).toHaveCount(0);

  // Only replies after the last open count: one more reply shows exactly 1.
  await page.getByTestId("channel-random").click();
  await expect(page.getByTestId("chat-title")).toHaveText("random");
  await emit(page, {
    id: reply(4),
    content: "Reply 4",
    parentEventId: ROOT,
    pubkey: TEST_IDENTITIES.bob.pubkey,
  });
  await expect(badge).toHaveText("1", { timeout: 15_000 });
  await expect(entry(page, ROOT)).toHaveAccessibleDescription("1 new reply");
});

test("keyboard rename, reorder and unpin; unpin leaves the thread intact", async ({
  page,
}) => {
  await seedPins(page, [
    {
      id: ROOT,
      channelId: GENERAL_ID,
      title: "Offsite planning",
      seen: 1,
      known: 1,
    },
    {
      id: OTHER,
      channelId: GENERAL_ID,
      title: "Budget review",
      seen: 0,
      known: 0,
    },
  ]);
  await openGeneralWithThreads(page, 1);

  await entry(page, ROOT).focus();
  await page.keyboard.press("F2");
  const input = page.getByTestId("pinned-thread-rename-input");
  await expect(input).toBeFocused();
  await input.fill("Offsite tab");
  await page.keyboard.press("Enter");
  await expect(entry(page, ROOT)).toContainText("Offsite tab");
  await expect(entry(page, ROOT)).toBeFocused();

  await page.keyboard.press("Alt+ArrowDown");
  await expect(list(page).locator("button[data-thread-pin-id]")).toHaveText([
    /Budget review/,
    /Offsite tab/,
  ]);
  await expect(entry(page, ROOT)).toBeFocused();

  // Space opens (native button activation).
  await page.keyboard.press("Space");
  await expect(page).toHaveURL(openThreadUrl);

  // Right-click Rename from the context menu keeps the field focused.
  await entry(page, OTHER).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await expect(input).toBeFocused();
  await input.fill("Budget tab");
  await page.keyboard.press("Enter");
  await expect(entry(page, OTHER)).toContainText("Budget tab");

  await entry(page, ROOT).focus();
  await page.keyboard.press("Delete");
  await expect(entry(page, ROOT)).toHaveCount(0);
  await expect(entry(page, OTHER)).toBeFocused();
  // The thread itself is untouched.
  await page.getByTestId("channel-general").click();
  await expect(
    page.locator(`[data-message-id="${ROOT}"]`).first(),
  ).toBeVisible();

  const stored = await page.evaluate(
    (key) => localStorage.getItem(key),
    PINS_KEY,
  );
  expect(
    JSON.parse(stored ?? "[]").map((pin: { id: string }) => pin.id),
  ).toEqual([OTHER]);
});
