import { expect, type Locator, type Page, test } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

// Thread status slice 1 (buzz-thread-status CONTRACT V1): kind 7 on the root
// with buzz:thread-status + buzz:prev-status. The viewer is the mock identity.
const VIEWER = "deadbeef".repeat(8);
const ALICE = TEST_IDENTITIES.alice.pubkey;

let tick = 0;
type Emitted = { id: string };

async function emit(page: Page, input: Record<string, unknown>) {
  tick += 1;
  return page.evaluate(
    (message) =>
      (
        window as unknown as {
          __BUZZ_E2E_EMIT_MOCK_MESSAGE__: (value: unknown) => Emitted;
        }
      ).__BUZZ_E2E_EMIT_MOCK_MESSAGE__(message),
    {
      channelName: "general",
      createdAt: Math.floor(Date.now() / 1_000) + 60 + tick,
      ...input,
    },
  );
}

/** Another signer's status event (contract wire); content is display-only. */
const status = (
  page: Page,
  pubkey: string,
  root: string,
  state: string,
  prev: string,
  turn: string[] = [],
) =>
  emit(page, {
    // Stamped in the past: the viewer's own hotkey publishes are signed "now",
    // and latest-wins (CONTRACT §3 step 4) must order them after these.
    createdAt: Math.floor(Date.now() / 1_000) - 600 + tick,
    kind: 7,
    pubkey,
    content: "\u{1F535}",
    extraTags: [
      ["e", root],
      ["buzz:thread-status", "1", state],
      ["buzz:prev-status", prev],
      ...turn.map((key) => ["buzz:turn", key]),
    ],
  });

const pill = (row: Locator) => row.getByTestId("thread-status-trigger");

async function openTab(page: Page, tab: "messages" | "open" | "done") {
  await page.getByTestId("thread-status-tab-select").selectOption(tab);
}

/** Press a status hotkey on the focused root and wait for the relay echo. */
async function setByHotkey(row: Locator, key: string, expected: string) {
  await pill(row).focus();
  await row.page().keyboard.press(key);
  await expect(pill(row)).toHaveAttribute("aria-label", expected);
}

test("thread status: pill, Open/Done tabs, reopen and concurrent changes", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await expect(page.getByTestId("chat-title")).toHaveText("general");
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
              channelName: "general",
              kind: 7,
            }) ?? false,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);

  const root = await emit(page, {
    content: "Thread status e2e: review the copy",
    pubkey: ALICE,
  });
  const row = page
    .getByTestId("message-row")
    .filter({ hasText: "Thread status e2e: review the copy" })
    .last();
  await expect(row).toBeVisible();
  const listRow = (scope: Locator | Page) =>
    scope
      .getByTestId("thread-status-row")
      .filter({ hasText: "Thread status e2e: review the copy" });

  // (1) Open with a turn (alice waits on the viewer): pill + Needs you.
  await status(page, ALICE, root.id, "open", "none", [VIEWER]);
  await expect(pill(row)).toHaveAttribute(
    "aria-label",
    "Thread status: Open · waiting on You",
  );
  // A status event is never a reaction pill.
  await expect(
    row.getByRole("button", { name: /^Toggle .* reaction$/ }),
  ).toHaveCount(0);
  await openTab(page, "open");
  await expect(page.getByTestId("thread-status-tab-select")).toContainText(
    "Open · 1 (1 need you)",
  );
  await expect(
    listRow(
      page.locator('section[aria-labelledby="thread-status-group-needs-you"]'),
    ),
  ).toBeVisible();

  // (2) In progress, then Done (real publish path: hotkeys on the root).
  await openTab(page, "messages");
  await setByHotkey(row, "p", "Thread status: In progress · You");
  await setByHotkey(row, "d", "Thread status: Done");
  await openTab(page, "open");
  await expect(listRow(page)).toHaveCount(0);
  await openTab(page, "done");
  await expect(listRow(page)).toHaveCount(1);

  // (3) Reopen: back in Open.
  await openTab(page, "messages");
  await setByHotkey(row, "o", "Thread status: Open");
  await openTab(page, "open");
  await expect(listRow(page)).toHaveCount(1);
  await openTab(page, "done");
  await expect(listRow(page)).toHaveCount(0);

  // (4) Two writers saw the same prev: the newest wins, flagged concurrent.
  await openTab(page, "messages");
  const forkRoot = await emit(page, {
    content: "Thread status e2e: concurrent change",
    pubkey: ALICE,
  });
  const forkRow = page
    .getByTestId("message-row")
    .filter({ hasText: "Thread status e2e: concurrent change" })
    .last();
  const base = await status(page, ALICE, forkRoot.id, "open", "none");
  await expect(pill(forkRow)).toHaveAttribute(
    "aria-label",
    "Thread status: Open",
  );
  await status(page, ALICE, forkRoot.id, "open", base.id, [VIEWER]);
  await status(page, VIEWER, forkRoot.id, "done", base.id);
  await expect(pill(forkRow)).toHaveAttribute(
    "aria-label",
    "Thread status: Done, changed concurrently",
  );
  await expect(pill(forkRow)).toContainText("changed concurrently");
});

/** Header bottom vs the virtualized timeline's resting content top. */
const headerVsTimeline = (page: Page) =>
  page.evaluate(() => {
    const header = document.querySelector('[data-testid="chat-header"]');
    const timeline = document.querySelector('[data-testid="message-timeline"]');
    if (!header || !timeline) throw new Error("header or timeline missing");
    // The scroller that holds the rows (the virtualized list) and the top
    // padding the rows rest under when scrolled to the top.
    let scroller: Element | null = timeline.querySelector(
      '[data-testid="message-row"]',
    );
    while (
      scroller &&
      !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)
    )
      scroller = scroller.parentElement;
    if (!scroller) throw new Error("no scrolling ancestor of the rows");
    const padding = (el: Element | null) =>
      el ? Number.parseFloat(getComputedStyle(el).paddingTop) || 0 : 0;
    return {
      headerBottom: header.getBoundingClientRect().bottom,
      contentTopAtRest:
        scroller.getBoundingClientRect().top +
        Math.max(padding(scroller), padding(scroller.firstElementChild)),
    };
  });

/**
 * 11.9 regression (nested-thread-routing.spec.ts:201). A thread-status row in
 * the floating header made the DM header 88 px instead of 56 px. The
 * virtualized timeline pads a fixed 4.5rem under the header, so the header
 * covered the top 16 px of the timeline and intercepted the top thread's
 * open-panel click (diag: elementFromPoint = chat-header in 8/8). Same DM and
 * content as nested-thread-routing.spec.ts:201.
 */
test("the thread-status control never grows the DM header over the timeline", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-alice-tyler").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
          channelName: "alice-tyler",
        }),
      ),
    )
    .toBe(true);
  const root = "91".repeat(32);
  await page.evaluate(
    ({ root, pubkey }) => {
      const emitMessage = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emitMessage) throw Error("Missing emitter");
      const child = "92".repeat(32);
      const other = "94".repeat(32);
      let createdAt = Math.floor(Date.now() / 1000) + 10;
      for (const [id, content, parentEventId] of [
        [root, "Release plan thread", undefined],
        [child, "Rollback deployment branch", root],
        ["93".repeat(32), "Receipts verification subthread", child],
        [other, "Independent lunch discussion", undefined],
        ["95".repeat(32), "Receipts verification foreign branch", other],
      ] as const)
        emitMessage({
          id,
          content,
          parentEventId,
          pubkey,
          channelName: "alice-tyler",
          createdAt: createdAt++,
        });
    },
    { root, pubkey: TEST_IDENTITIES.bob.pubkey },
  );
  // The status control is present in this DM.
  await expect(page.getByTestId("thread-status-tabs")).toBeVisible();
  const opener = page.locator(
    `[data-testid="open-thread-side-panel"][data-thread-head-id="${root}"]`,
  );
  await expect(opener).toHaveCount(1);
  // The top root's open-panel button is hittable where it rests: its centre
  // hit-tests to the button itself, not to the floating header.
  await expect
    .poll(
      () =>
        opener.evaluate((button) => {
          const box = button.getBoundingClientRect();
          const hit = document.elementFromPoint(
            box.left + box.width / 2,
            box.top + box.height / 2,
          );
          return Boolean(hit && (hit === button || button.contains(hit)));
        }),
      { timeout: 5_000 },
    )
    .toBe(true);
  const geometry = () => headerVsTimeline(page);
  const closed = await geometry();
  expect(closed.headerBottom).toBeLessThanOrEqual(closed.contentTopAtRest);
  await opener.click();
  await expect(page.getByTestId("message-thread-panel")).toContainText(
    "Release plan thread",
  );
  const open = await geometry();
  expect(open.headerBottom).toBeLessThanOrEqual(open.contentTopAtRest);
});

// Narrow width, same DM (a DM has no "Started by" row, so the header is one
// row on 11.8; this isolates the status control).
test("the thread-status control never grows the DM header at a narrow width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 720 });
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-alice-tyler").click();
  await expect(page.getByTestId("chat-title")).toHaveText("alice-tyler");
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
          channelName: "alice-tyler",
        }),
      ),
    )
    .toBe(true);
  await emit(page, {
    channelName: "alice-tyler",
    content: "Thread status narrow DM root",
    pubkey: ALICE,
  });
  await expect(page.getByTestId("thread-status-tabs")).toBeVisible();
  await expect(
    page.getByTestId("message-timeline").getByTestId("message-row").first(),
  ).toBeVisible();
  const narrow = await headerVsTimeline(page);
  expect(narrow.headerBottom).toBeLessThanOrEqual(narrow.contentTopAtRest);
});
