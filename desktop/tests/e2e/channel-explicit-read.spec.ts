import fs from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

const VIEWER = "deadbeef".repeat(8);
const shots =
  process.env.BUZZ_CHANNEL_READ_SCREENSHOTS ?? "test-results/channel-read";
fs.mkdirSync(shots, { recursive: true });

// Reading state is compared in whole seconds. Dating arrivals ahead keeps every
// one of them strictly after the position captured by the setup's Mark read.
let tick = 0;

async function waitForLive(page: Page, channelName: string) {
  await expect
    .poll(
      () =>
        page.evaluate(
          (name) =>
            window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
              channelName: name,
            }) ?? false,
          channelName,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
}

async function emit(
  page: Page,
  content: string,
  input: Record<string, unknown> = {},
) {
  tick += 1;
  return page.evaluate(
    (message) =>
      (
        window as unknown as {
          __BUZZ_E2E_EMIT_MOCK_MESSAGE__: (value: unknown) => { id: string };
        }
      ).__BUZZ_E2E_EMIT_MOCK_MESSAGE__(message),
    {
      channelName: "general",
      content,
      pubkey: TEST_IDENTITIES.alice.pubkey,
      createdAt: Math.floor(Date.now() / 1_000) + 60 + tick,
      ...input,
    },
  );
}

async function open(page: Page, channel: string) {
  await page.getByTestId(`channel-${channel}`).click();
  await expect(page.getByTestId("chat-title")).toHaveText(channel);
}

const markers = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(
    (pubkey) =>
      JSON.parse(
        localStorage.getItem(`buzz.channel-read-state.v2:${pubkey}`) ?? "{}",
      ),
    VIEWER,
  );

/** A synced device's read-state event; any build may have written it. */
const remote = (page: Page, contexts: Record<string, number>) =>
  page.evaluate(
    (value) =>
      (
        window as unknown as {
          __BUZZ_E2E_EMIT_MOCK_READ_STATE__: (input: unknown) => unknown;
        }
      ).__BUZZ_E2E_EMIT_MOCK_READ_STATE__(value),
    {
      clientId: "another-device",
      slotId: "e2e00000000000000000000000000001",
      contexts,
      createdAt: Math.floor(Date.now() / 1_000) + 5,
    },
  );

const unread = (page: Page, channel = "general") =>
  expect(page.getByTestId(`channel-${channel}`)).toHaveCSS(
    "font-weight",
    "700",
  );
const read = (page: Page, channel = "general") =>
  expect(page.getByTestId(`channel-${channel}`)).not.toHaveCSS(
    "font-weight",
    "700",
  );
const divider = (page: Page) => page.getByTestId("message-unread-divider");
const markRead = (page: Page) => page.getByTestId("channel-mark-read");
const row = (page: Page, text: string) =>
  page.getByTestId("message-row").filter({ hasText: text }).first();

/** Open #general, read it deliberately, then leave so it can gather a backlog. */
async function start(page: Page, mode: "explicit" | "after-seen" = "explicit") {
  await installMockBridge(page);
  await page.goto("/");
  await open(page, "general");
  await waitForLive(page, "general");
  if (mode === "after-seen") {
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByTestId("settings-nav-appearance").click();
    await page.getByTestId("read-mode-after-seen").click();
    await page.getByTestId("settings-back-to-app").click();
    await open(page, "general");
  }
  // Mark read covers whatever the fixture seeded before this test began.
  await markRead(page).click();
  await expect(divider(page)).toHaveCount(0);
  await open(page, "random");
}

async function backlog(page: Page, count: number, label = "Backlog") {
  for (let index = 1; index <= count; index += 1)
    await emit(page, `${label} ${index} of ${count}`);
}

test("open and leave: nothing clears, and opening lands on the first unread message", async ({
  page,
}) => {
  await start(page);
  await backlog(page, 25);
  await unread(page);
  await open(page, "general");
  await expect(row(page, "Backlog 1 of 25")).toBeInViewport();
  await expect(divider(page)).toBeInViewport();
  await page.screenshot({ path: `${shots}/01-landed-on-first-unread.png` });
  await page.waitForTimeout(2_500);
  await unread(page);
  await page.keyboard.press("Escape");
  await open(page, "random");
  await unread(page);
  await open(page, "general");
  await expect(divider(page)).toBeInViewport();
  await unread(page);
});

test("scrolling to the end clears nothing; Mark read does, and the jump returns", async ({
  page,
}) => {
  await start(page);
  await backlog(page, 25);
  await open(page, "general");
  await expect(divider(page)).toBeInViewport();
  const timeline = page.getByTestId("message-timeline");
  await timeline.hover();
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(2_200);
  await unread(page);
  await page.getByTestId("message-scroll-to-latest").click();
  await expect(row(page, "Backlog 25 of 25")).toBeInViewport();
  await page.waitForTimeout(2_200);
  await unread(page);
  const pill = page.getByTestId("message-unread-pill");
  await expect(pill).toContainText("25 new messages");
  await expect(markRead(page)).toBeInViewport();
  await page.screenshot({ path: `${shots}/02-mark-read-at-newest.png` });
  await pill.click();
  await expect(divider(page)).toBeInViewport();
  await expect(pill).toHaveCount(0);
  await page.getByTestId("message-scroll-to-latest").click();
  await markRead(page).click();
  await expect(divider(page)).toHaveCount(0);
  await expect(markRead(page)).toHaveCount(0);
  await read(page);
  await page.screenshot({ path: `${shots}/03-after-mark-read.png` });
});

test("Shift+U reads the channel outside editors only", async ({ page }) => {
  await start(page);
  await backlog(page, 3);
  await open(page, "general");
  await unread(page);
  await page.getByTestId("message-input").click();
  await page.keyboard.press("Shift+U");
  await expect(page.getByTestId("message-input")).toContainText("U");
  await unread(page);
  await page.getByTestId("channel-general").focus();
  await page.keyboard.press("Shift+U");
  await read(page);
  await expect(divider(page)).toHaveCount(0);
});

test("replying reads the channel", async ({ page }) => {
  await start(page);
  await backlog(page, 3);
  await open(page, "general");
  await unread(page);
  await page.getByTestId("message-input").fill("On it");
  await page.getByTestId("send-message").click();
  await read(page);
  await expect(divider(page)).toHaveCount(0);
});

test("a background arrival while the channel is open stays unread", async ({
  page,
}) => {
  await start(page);
  await open(page, "general");
  await read(page);
  await emit(page, "Arrived while open");
  await expect(row(page, "Arrived while open")).toBeInViewport();
  await page.waitForTimeout(2_200);
  await unread(page);
  await expect(divider(page)).toBeVisible();
  await page.screenshot({ path: `${shots}/04-arrival-while-open.png` });
  await markRead(page).click();
  await read(page);
  await emit(page, "A second arrival");
  await expect(row(page, "A second arrival")).toBeInViewport();
  await unread(page);
});

test("an auto-expanded reply stays New until it is clicked", async ({
  page,
}) => {
  await start(page);
  await open(page, "general");
  const root = await emit(page, "Which build has the fix?", {
    pubkey: VIEWER,
  });
  const reply = await emit(page, "Build five has it.", {
    parentEventId: root.id,
  });
  const inline = page.getByTestId("inline-thread").filter({
    hasText: "Build five has it.",
  });
  await expect(inline).toBeVisible();
  await page.getByTestId("message-timeline").hover();
  await page.mouse.wheel(0, -200);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(2_500);
  expect((await markers(page))[`msg:${reply.id}`]).toBeUndefined();
  await inline.getByText("Build five has it.", { exact: true }).click();
  await expect
    .poll(async () => (await markers(page))[`msg:${reply.id}`] ?? null)
    .not.toBeNull();
  const later = await emit(page, "And build six too.", {
    parentEventId: root.id,
  });
  await page.waitForTimeout(2_200);
  expect((await markers(page))[`msg:${later.id}`]).toBeUndefined();
});

test("mention and DM badges survive opening and clear on Mark read", async ({
  page,
}) => {
  await start(page);
  const badge = () =>
    page.evaluate(
      () =>
        (window as unknown as { __BUZZ_E2E_APP_BADGE_COUNT__?: number })
          .__BUZZ_E2E_APP_BADGE_COUNT__ ?? 0,
    );
  await page.waitForTimeout(2_000);
  const before = await badge();
  await emit(page, "@you please look", { mentionPubkeys: [VIEWER] });
  await emit(page, "Direct note", { channelName: "alice-tyler" });
  await expect.poll(badge).toBe(before + 2);
  await open(page, "general");
  await page.waitForTimeout(2_200);
  expect(await badge()).toBe(before + 2);
  await page.screenshot({ path: `${shots}/05-badges-after-opening.png` });
  await markRead(page).click();
  await expect.poll(badge).toBe(before + 1);
  await page.getByTestId("channel-alice-tyler").click();
  await page.waitForTimeout(2_200);
  expect(await badge()).toBe(before + 1);
  await markRead(page).click();
  await expect.poll(badge).toBe(before);
});

test("two windows: a deliberate read in one clears the other, opening does not", async ({
  browser,
}) => {
  const sentAt = Math.floor(Date.now() / 1_000) + 600;
  const first = await (await browser.newContext()).newPage();
  const second = await (await browser.newContext()).newPage();
  for (const page of [first, second]) {
    await start(page);
    await emit(page, "Seen by both windows", {
      createdAt: sentAt,
      id: "f".repeat(64),
    });
    await unread(page);
  }
  /** Deliver what the first window would publish to the second. */
  const sync = async () => {
    const state = await markers(first);
    await remote(
      second,
      Object.fromEntries(
        Object.entries(state).map(([key, at]) => [
          key,
          Math.floor(Date.parse(at) / 1_000),
        ]),
      ),
    );
  };
  await open(first, "general");
  await first.waitForTimeout(2_200);
  await sync();
  await second.waitForTimeout(500);
  await unread(second);
  await markRead(first).click();
  await read(first);
  await first.waitForTimeout(1_200);
  await sync();
  await read(second);
});

test("an older build opening the channel elsewhere cannot clear it here", async ({
  page,
}) => {
  await start(page);
  await backlog(page, 3);
  // Local state is written at most once a second.
  await page.waitForTimeout(1_500);
  const state = await markers(page);
  const key = Object.keys(state).find(
    (id) =>
      id.startsWith("cread:") &&
      state[id] === state[id.slice("cread:".length)] &&
      Date.parse(state[id]) > 1_000,
  );
  if (!key) throw new Error("no deliberate position was stored");
  const channelId = key.slice("cread:".length);
  const future = Math.floor(Date.now() / 1_000) + 600;
  await remote(page, { [channelId]: future });
  await page.waitForTimeout(800);
  await unread(page);
  await open(page, "general");
  await expect(divider(page)).toBeInViewport();
  await remote(page, { [key]: future });
  await read(page);
  await expect(divider(page)).toHaveCount(0);
});

test("after-seen mode clears up to what was displayed and never past it", async ({
  page,
}) => {
  await start(page, "after-seen");
  await backlog(page, 25);
  await open(page, "general");
  await expect(divider(page)).toBeInViewport();
  await page.screenshot({ path: `${shots}/06-after-seen-landed.png` });
  await page.waitForTimeout(2_500);
  // The newest is still below the fold, so the channel stays unread.
  await unread(page);
  const top = async () =>
    Math.max(
      0,
      ...Object.entries(await markers(page))
        .filter(([key]) => key.startsWith("ctop:"))
        .map(([, at]) => Date.parse(at)),
    );
  await expect.poll(top).toBeGreaterThan(0);
  const newest = Math.floor(Date.now() / 1_000) + 60 + tick;
  expect((await top()) / 1_000).toBeLessThan(newest - 15);
  // Jumping to the end displays the newest without crossing the unseen middle.
  await page.getByTestId("message-scroll-to-latest").click();
  await expect(row(page, "Backlog 25 of 25")).toBeInViewport();
  await page.waitForTimeout(2_200);
  await unread(page);
  // Reading through the rest clears it.
  const timeline = page.getByTestId("message-timeline");
  await page.getByTestId("message-unread-pill").click();
  await expect(divider(page)).toBeInViewport();
  await timeline.hover();
  for (let step = 0; step < 8; step += 1) {
    await page.waitForTimeout(1_400);
    await page.mouse.wheel(0, 250);
  }
  await page.waitForTimeout(1_500);
  await read(page);
});

test("settings name both modes and default to the deliberate one", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await open(page, "general");
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByTestId("settings-nav-appearance").click();
  const settings = page.getByTestId("read-mode-settings");
  await settings.scrollIntoViewIfNeeded();
  await expect(page.getByTestId("read-mode-explicit")).toBeVisible();
  await expect(settings).toContainText("Opening a channel");
  await settings.screenshot({ path: `${shots}/07-setting.png` });
});

test("Mark read stays on the newest channel message when a thread reply is newer", async ({
  page,
}) => {
  await start(page);
  const root = await emit(page, "Newest channel message");
  await emit(page, "A newer reply", { parentEventId: root.id });
  await open(page, "general");
  await unread(page);
  await markRead(page).click();
  await expect(divider(page)).toHaveCount(0);
  await read(page);
});
