import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

const VIEWER = "deadbeef".repeat(8);
const shots =
  process.env.BUZZ_AUTOEXPAND_SCREENSHOTS ?? "test-results/autoexpand";
async function ready(page: Page) {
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
}
function emitter(page: Page) {
  let index = 0;
  const base = Math.floor(Date.now() / 1000) + 10;
  return async (
    content: string,
    parentEventId?: string,
    pubkey = TEST_IDENTITIES.bob.pubkey,
    age = 0,
  ) => {
    const input = {
      content,
      parentEventId,
      pubkey,
      id: (5000 + index).toString(16).padStart(64, "0"),
      createdAt: base + index++ - age,
    };
    return page.evaluate(
      (input) =>
        window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__!({
          ...input,
          channelName: "general",
        }),
      input,
    );
  };
}
const inline = (page: Page, id: string) =>
  page.locator(`[data-testid="inline-thread"][data-thread-head-id="${id}"]`);
const toggle = (page: Page, id: string) =>
  page.locator(
    `[data-testid="message-thread-summary"][data-thread-head-id="${id}"]`,
  );
async function preferences(
  page: Page,
  channels: "collapsed" | "smart" | "expanded",
  replies: "collapsed" | "smart" | "expanded",
  layout?: "focus",
) {
  await page.keyboard.press("ControlOrMeta+,");
  await expect(page.getByTestId("settings-view")).toBeVisible();
  await page.getByTestId("settings-nav-appearance").click();
  await page.getByTestId(`thread-display-channels-${channels}`).click();
  await page.getByTestId(`thread-display-replies-${replies}`).click();
  if (layout) await page.getByTestId(`thread-layout-${layout}`).click();
  await page.getByTestId("settings-back-to-app").click();
  await page.getByTestId("channel-random").click();
  await ready(page);
}
async function marker(page: Page, id: string) {
  return page.evaluate(
    ({ pubkey, id }) =>
      JSON.parse(
        localStorage.getItem(`buzz.channel-read-state.v2:${pubkey}`) ?? "{}",
      )[`msg:${id}`] ?? null,
    { pubkey: VIEWER, id },
  );
}
// Bead buzz-lanes-uqe (12.1): a programmatic scroll that leaves the live end
// (here the test's own scrollTop write and scrollIntoViewIfNeeded) leaves
// the live tail the way a wheel does; the timeline no longer pins straight
// back to the bottom. That is intended. So the command and its agent answer
// now arrive while the reader is in history, below the viewport, and the
// answer is auto-expanded once the reader returns to the live end, by the
// "N new messages"/Jump to latest pill or by wheeling down to it (the row
// mounts, then Smart decides), without a click on the thread.
for (const returnPath of ["pill", "wheel"] as const)
  test(`Smart exposes historical Q&A and first agent answer without a click; saved collapse wins (${returnPath} return)`, async ({
    page,
  }) => {
    const agent = "ab".repeat(32);
    await installMockBridge(page, {
      searchProfiles: [{ pubkey: agent, displayName: "Ava", isAgent: true }],
    });
    await page.addInitScript((pubkey) => {
      const value = new Date(Date.now() - 172800000 + 1000000).toISOString();
      const ids = [5000, 5001].map(
        (id) => `msg:${id.toString(16).padStart(64, "0")}`,
      );
      localStorage.setItem(
        `buzz.channel-read-state.v2:${pubkey}`,
        JSON.stringify(Object.fromEntries(ids.map((id) => [id, value]))),
      );
    }, VIEWER);
    await page.goto("/");
    await ready(page);
    const emit = emitter(page);
    const q = await emit(
      "Which build includes the sidebar fix?",
      undefined,
      TEST_IDENTITIES.bob.pubkey,
      172800,
    );
    const a = await emit(
      "Build 4; build 5 adds inline reading.",
      q.id,
      TEST_IDENTITIES.bob.pubkey,
      172800,
    );
    const timeline = page.getByTestId("message-timeline");
    await timeline.evaluate((node) => {
      node.scrollTop = 0;
    });
    await expect(inline(page, q.id)).toContainText(
      "Build 4; build 5 adds inline reading.",
    );
    await inline(page, q.id)
      .getByText("Build 4; build 5 adds inline reading.", { exact: true })
      .scrollIntoViewIfNeeded();
    await expect.poll(() => marker(page, a.id)).not.toBeNull();

    // The reader stays in history: real wheel input up to the top of the
    // timeline, so the premise does not depend on whether the scrolls above
    // landed inside the hook's pin settle window, and the command emitted
    // next lands well below the viewport.
    const latest = page.getByTestId("message-scroll-to-latest");
    const box = await timeline.boundingBox();
    if (!box) throw new Error("Missing timeline");
    const position = () =>
      timeline.evaluate((node) => ({
        top: node.scrollTop,
        bottom: node.scrollHeight - node.clientHeight - node.scrollTop,
      }));
    // Several real wheel steps per poll, so a long history fits the default
    // poll budget (review REVIEW-121C-AX77-SONNET); no scrollTop writes.
    const wheelUntil = async (
      deltaY: number,
      done: (at: { top: number; bottom: number }) => boolean,
    ) => {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await expect
        .poll(async () => {
          for (let step = 0; step < 4; step++) {
            if (done(await position())) return true;
            await page.mouse.wheel(0, deltaY);
          }
          return done(await position());
        })
        .toBe(true);
    };
    await wheelUntil(-400, (at) => at.top <= 2);
    await expect(latest).toBeVisible();

    const command = await emit("Check the CI result", undefined, VIEWER);
    await expect(inline(page, command.id)).toHaveCount(0);
    const focusAnchor = page.getByRole("button", {
      name: "Toggle Sidebar",
      exact: true,
    });
    await focusAnchor.focus();
    await expect(focusAnchor).toBeFocused();
    const agentAnswer = await emit(
      "All required checks passed.",
      command.id,
      agent,
    );
    // Still in history when the answer arrives, and not expanded yet: the
    // expansion below happens on the return (review: anti-vacuity).
    await expect(latest).toBeVisible();
    await expect(inline(page, command.id)).toHaveCount(0);
    await expect(page.getByTestId("message-thread-panel")).toHaveCount(0);
    await expect(focusAnchor).toBeFocused();

    // Back to the live end; no click on the thread, no scrollTop write and
    // no scrollIntoView before the expansion is asserted.
    if (returnPath === "pill") {
      await latest.click();
    } else {
      await wheelUntil(400, (at) => at.bottom <= 2);
    }
    await expect(
      timeline.locator(
        `[data-testid="message-row"][data-message-id="${command.id}"]`,
      ),
    ).toBeVisible();
    await expect(inline(page, command.id)).toContainText(
      "All required checks passed.",
    );
    await expect(page.getByTestId("message-thread-panel")).toHaveCount(0);
    // Clicking the pill focuses the pill; wheeling keeps the reader's focus.
    if (returnPath === "wheel") await expect(focusAnchor).toBeFocused();

    await inline(page, command.id)
      .getByText("All required checks passed.", { exact: true })
      .scrollIntoViewIfNeeded();
    // Auto-expanded and on screen is not read; a click on the reply is.
    await page.waitForTimeout(2_200);
    expect(await marker(page, agentAnswer.id)).toBeNull();
    await inline(page, command.id)
      .getByText("All required checks passed.", { exact: true })
      .click();
    await expect.poll(() => marker(page, agentAnswer.id)).not.toBeNull();
    const keys = await page.evaluate(() =>
      Object.keys(localStorage).filter((key) =>
        key.startsWith("buzz-thread-expansion.v1:"),
      ),
    );
    expect(keys).toEqual([]);
    fs.mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: `${shots}/smart-answers-${returnPath}.png` });
    await toggle(page, q.id).scrollIntoViewIfNeeded();
    await expect(toggle(page, q.id)).toHaveAttribute("aria-expanded", "true");
    await toggle(page, q.id).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(inline(page, q.id)).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(inline(page, q.id)).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(inline(page, q.id)).toHaveCount(0);
    const hidden = await emit("A later hidden reply stays unread.", q.id);
    await expect(toggle(page, q.id)).toHaveAttribute("aria-expanded", "false");
    expect(await marker(page, hidden.id)).toBeNull();
    await page.getByTestId("channel-random").click();
    await ready(page);
    await expect(inline(page, q.id)).toHaveCount(0);
    expect(await marker(page, hidden.id)).toBeNull();
  });

// Bead buzz-lanes-j6z (root 2026-12-18). Jacob: long or code-heavy AI
// replies stayed collapsed in inline threads; Smart only opened answers that
// passed the short-reply test (<=600 chars, <=8 lines, no code). A finished
// agent reply is an answer at any length, and a thread whose newest reply is
// from an agent qualifies, whatever its size.
test("Smart opens a long code-fenced agent answer without a click", async ({
  page,
}) => {
  const agent = "ab".repeat(32);
  await installMockBridge(page, {
    searchProfiles: [{ pubkey: agent, displayName: "Ava", isAgent: true }],
  });
  await page.goto("/");
  await ready(page);
  const emit = emitter(page);
  const command = await emit("Refactor the CI config", undefined, VIEWER);
  const code = Array.from(
    { length: 36 },
    (_, line) => `  step_${line}: run ./ci.sh --stage ${line}`,
  ).join("\n");
  await emit(
    `Done. The new pipeline:\n\n\`\`\`yaml\njobs:\n${code}\n\`\`\`\n\nAll required checks passed.`,
    command.id,
    agent,
  );
  await expect(inline(page, command.id)).toContainText(
    "All required checks passed.",
  );
  await expect(inline(page, command.id)).toContainText("step_35");
  await expect(page.getByTestId("message-thread-panel")).toHaveCount(0);
  await expect(toggle(page, command.id)).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

test("Smart opens a longer thread whose newest reply is an agent's", async ({
  page,
}) => {
  const agent = "ab".repeat(32);
  await installMockBridge(page, {
    searchProfiles: [{ pubkey: agent, displayName: "Ava", isAgent: true }],
  });
  await page.goto("/");
  await ready(page);
  const emit = emitter(page);
  const root = await emit("Plan for the release notes", undefined, VIEWER);
  for (const point of ["scope", "owners", "dates", "risks", "format"])
    await emit(`Point: ${point}`, root.id, TEST_IDENTITIES.bob.pubkey);
  await emit(
    `Summary of the five points:\n\n\`\`\`md\n- scope\n- owners\n- dates\n- risks\n- format\n\`\`\``,
    root.id,
    agent,
  );
  await expect(inline(page, root.id)).toContainText(
    "Summary of the five points",
  );
  await expect(page.getByTestId("message-thread-panel")).toHaveCount(0);
});
test("nested choices synchronize with the side panel and beat later Expanded defaults", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await ready(page);
  await preferences(page, "collapsed", "collapsed");
  const emit = emitter(page);
  const root = await emit("Review the deployment plan");
  const branch = await emit("Signing and notarization", root.id);
  const leaf = await emit("Retain the rollback copy.", branch.id);
  await expect(inline(page, root.id)).toHaveCount(0);
  await toggle(page, root.id).click();
  const box = inline(page, root.id);
  await expect(
    box.getByText("Signing and notarization", { exact: true }),
  ).toBeVisible();
  await expect(
    box.getByText("Retain the rollback copy.", { exact: true }),
  ).toHaveCount(0);
  expect(await marker(page, leaf.id)).toBeNull();
  const branchToggle = box.locator(
    `[data-testid="inline-branch-toggle"][data-thread-head-id="${branch.id}"]`,
  );
  await branchToggle.click();
  await expect(
    box.getByText("Retain the rollback copy.", { exact: true }),
  ).toBeVisible();
  await page
    .locator(
      `[data-testid="open-thread-side-panel"][data-thread-head-id="${root.id}"]`,
    )
    .click();
  const side = page.getByTestId("message-thread-panel");
  await expect(
    side.getByText("Retain the rollback copy.", { exact: true }),
  ).toBeVisible();
  await branchToggle.click();
  await expect(
    box.getByText("Retain the rollback copy.", { exact: true }),
  ).toHaveCount(0);
  await expect(
    side.getByText("Retain the rollback copy.", { exact: true }),
  ).toHaveCount(0);
  await preferences(page, "collapsed", "expanded");
  await expect(
    box.getByText("Retain the rollback copy.", { exact: true }),
  ).toHaveCount(0);
  await expect(
    box.locator(
      `[data-testid="inline-branch-toggle"][data-thread-head-id="${branch.id}"]`,
    ),
  ).toHaveAttribute("aria-expanded", "false");
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/shared-saved-collapse.png` });
});
test("Open full thread shows a long discussion from the inline preview in one click", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installMockBridge(page);
  await page.goto("/");
  await ready(page);
  await preferences(page, "expanded", "expanded");
  const emit = emitter(page);
  const root = await emit("A thirty-reply discussion");
  for (let i = 1; i <= 30; i++) await emit(`Long reply ${i}`, root.id);

  const box = inline(page, root.id);
  await expect(box.getByTestId("message-row")).toHaveCount(8);
  await box.getByRole("button", { name: "Open full thread" }).click();
  const panel = page.getByTestId("message-thread-panel");
  await expect(panel.getByText("Long reply 1", { exact: true })).toHaveCount(1);
  await expect(panel.getByText("Long reply 30", { exact: true })).toHaveCount(
    1,
  );
  expect(errors).toEqual([]);
});

test("Expanded uses bounded pages/rows and does not acknowledge unloaded replies", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await ready(page);
  await preferences(page, "expanded", "expanded");
  const rootId = (9000).toString(16).padStart(64, "0");
  const lastId = (9055).toString(16).padStart(64, "0");
  await page.evaluate(
    ({ rootId, pubkey }) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__!;
      const now = Math.floor(Date.now() / 1000) + 10;
      emit({
        id: rootId,
        content: "A longer project discussion",
        channelName: "general",
        pubkey,
        createdAt: now,
      });
      for (let i = 1; i <= 55; i++)
        emit({
          id: (9000 + i).toString(16).padStart(64, "0"),
          content: `Bounded reply ${i}`,
          parentEventId: rootId,
          channelName: "general",
          pubkey,
          createdAt: now + i,
        });
    },
    { rootId, pubkey: TEST_IDENTITIES.bob.pubkey },
  );
  const box = inline(page, rootId);
  await expect(box.getByTestId("message-row")).toHaveCount(8);
  await expect(box.getByText("Bounded reply 55", { exact: true })).toHaveCount(
    0,
  );
  expect(await marker(page, lastId)).toBeNull();
  const reads = () =>
    page.evaluate(
      (rootId) =>
        (window.__BUZZ_E2E_COMMAND_PAYLOADS__ ?? [])
          .filter(
            (entry) =>
              entry.command === "get_thread_replies" &&
              (entry.payload as { rootEventId?: string }).rootEventId ===
                rootId,
          )
          .map(
            (entry) => entry.payload as { limit?: number; cursor?: unknown },
          ),
      rootId,
    );
  const initial = await reads();
  expect(initial.length).toBeGreaterThan(0);
  expect(initial.every((read) => read.limit === 20 && !read.cursor)).toBe(true);
  await expect(box.getByTestId("inline-thread-hidden-count")).toHaveText(
    "47 more replies",
  );
  await box.getByRole("button", { name: /^Show all 55 replies\b/ }).click();
  await expect(box.getByTestId("message-row")).toHaveCount(55);
  expect(await marker(page, lastId)).toBeNull();
  expect((await reads()).every((read) => read.limit === 20)).toBe(true);
  fs.mkdirSync(shots, { recursive: true });
  await page
    .locator(
      `[data-testid="open-thread-side-panel"][data-thread-head-id="${rootId}"]`,
    )
    .click();
  const panel = page.getByTestId("message-thread-panel");
  await expect(panel.getByTestId("message-row")).toHaveCount(41);
  await panel.getByRole("button", { name: /Show earlier replies/ }).click();
  await expect(
    panel.getByText("Bounded reply 1", { exact: true }),
  ).toBeVisible();
  await panel.getByRole("button", { name: /Show later replies/ }).click();
  await expect(panel.getByTestId("message-row")).toHaveCount(41);
  await expect(
    panel.getByText("Bounded reply 55", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${shots}/bounded-narrow.png` });
});

test("focused thread keyboard disclosure retains focus after branch/root collapse and expansion", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await ready(page);
  await preferences(page, "collapsed", "expanded", "focus");
  const emit = emitter(page);
  const root = await emit("Keyboard review discussion");
  const branch = await emit("Signing details", root.id);
  await emit("Preserve the rollback bundle.", branch.id);
  await page
    .locator(
      `[data-testid="open-thread-side-panel"][data-thread-head-id="${root.id}"]`,
    )
    .click();
  const panel = page.getByTestId("message-thread-panel");
  await expect(
    panel.getByText("Preserve the rollback bundle.", { exact: true }),
  ).toBeVisible();
  const disclosure = (id: string, open: boolean) =>
    panel.locator(
      `button[data-thread-head-id="${id}"][aria-expanded="${open}"]`,
    );
  await disclosure(branch.id, true).focus();
  await page.keyboard.press("Enter");
  await expect(disclosure(branch.id, false)).toBeFocused();
  await expect(
    panel.getByText("Preserve the rollback bundle.", { exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(disclosure(branch.id, true)).toBeFocused();
  await expect(
    panel.getByText("Preserve the rollback bundle.", { exact: true }),
  ).toBeVisible();
  await disclosure(root.id, true).focus();
  await page.keyboard.press("Space");
  await expect(disclosure(root.id, false)).toBeFocused();
  await expect(panel.getByText("Signing details", { exact: true })).toHaveCount(
    0,
  );
  await page.keyboard.press("ArrowRight");
  await expect(disclosure(root.id, true)).toBeFocused();
  await expect(
    panel.getByText("Preserve the rollback bundle.", { exact: true }),
  ).toBeVisible();
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/focused-keyboard-disclosure.png` });
});
