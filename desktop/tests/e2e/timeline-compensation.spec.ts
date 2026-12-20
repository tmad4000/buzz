import { expect, test } from "@playwright/test";
import { waitForMockChannelHeadReady } from "../helpers/channelHeadReady";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

// Bead buzz-lanes-uqe (12.1), real-browser proof requested by
// REVIEW-121-UQE2-SONNET for 29aaef14c. g1d now tells a layout-change-frame
// scroll apart by the HELD ROW: a scroll that carries the row with it is
// adopted; genuine compensation keeps the row in place. That holds only if
// virtua 0.49.3 repositions rows (in its commit) BEFORE the browser fires
// its compensation scroll event. If it did not, a compensation scroll
// would look like the row being carried, be adopted, and the held row
// would visibly jump. Here content grows ABOVE a hovered row (an image or
// embed loading), and the row must stay put.

const GENERAL = "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50";

test("content growing above a hovered row keeps the row in place", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await waitForMockChannelHeadReady(page, "general", GENERAL);

  // Enough rows to scroll well away from the top and the bottom.
  await page.evaluate((pubkey) => {
    const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
    if (!emit) throw new Error("Missing mock emitter");
    const createdAt = Math.floor(Date.now() / 1000) + 30;
    for (let i = 0; i < 24; i++)
      emit({
        id: (i + 16).toString(16).padStart(2, "0").repeat(32),
        content: Array.from(
          { length: 3 },
          (_, j) => `Compensation row ${i}, paragraph ${j}`,
        ).join("\n\n"),
        pubkey,
        channelName: "general",
        createdAt: createdAt + i,
      });
  }, TEST_IDENTITIES.bob.pubkey);

  const timeline = page.getByTestId("message-timeline");
  await expect(
    timeline.getByText("Compensation row 23, paragraph 0"),
  ).toBeVisible();
  const box = await timeline.boundingBox();
  if (!box) throw new Error("Missing timeline");

  // A reader's wheel into the middle of the channel.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(async () => {
      const position = await timeline.evaluate((element) => ({
        top: element.scrollTop,
        bottom: element.scrollHeight - element.clientHeight - element.scrollTop,
      }));
      if (position.bottom < 900) await page.mouse.wheel(0, -300);
      return position.bottom >= 900 && position.top >= 900;
    })
    .toBe(true);
  await page.waitForTimeout(300);

  // The row nearest the middle of the timeline, and a mounted row entirely
  // above the viewport (virtua's buffer), whose content will grow.
  const plan = await timeline.evaluate((scroller) => {
    const view = scroller.getBoundingClientRect();
    const rows = [
      ...scroller.querySelectorAll<HTMLElement>(
        '[data-testid="message-row"][data-message-id]',
      ),
    ];
    // The row nearest the middle that lies fully inside the viewport (lane
    // d121f u2-comp repeat3: nothing spanned the exact middle, e.g. a day
    // divider or a gap sat there, so "the row under the middle" was null).
    const middle = view.top + view.height / 2;
    const held = rows
      .filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.top >= view.top && rect.bottom <= view.bottom;
      })
      .sort((a, b) => {
        const distance = (row: HTMLElement) => {
          const rect = row.getBoundingClientRect();
          return Math.abs((rect.top + rect.bottom) / 2 - middle);
        };
        return distance(a) - distance(b);
      })[0];
    const above = rows
      .filter((row) => row.getBoundingClientRect().bottom < view.top - 20)
      .at(-1);
    return {
      heldId: held?.dataset.messageId ?? null,
      aboveId: above?.dataset.messageId ?? null,
    };
  });
  expect(
    plan.heldId,
    "a row fully inside the viewport, nearest its middle",
  ).not.toBeNull();
  expect(plan.aboveId, "a mounted row above the viewport").not.toBeNull();
  const held = timeline.locator(
    `[data-testid="message-row"][data-message-id="${plan.heldId}"]`,
  );
  // Hold the row the way a reader does.
  await held.hover();
  await page.waitForTimeout(200);

  const before = await timeline.evaluate(
    (scroller, heldId) => ({
      rowTop: (
        scroller.querySelector(
          `[data-testid="message-row"][data-message-id="${heldId}"]`,
        ) as HTMLElement
      ).getBoundingClientRect().top,
      scrollTop: scroller.scrollTop,
    }),
    plan.heldId,
  );

  // An image or embed loads in the row above the viewport: +180 px.
  const samples = await timeline.evaluate(
    async (scroller, { heldId, aboveId }) => {
      const body = scroller.querySelector(
        `[data-testid="message-row"][data-message-id="${aboveId}"] [data-testid="message-body"]`,
      );
      if (!body) throw new Error("Missing message body above the viewport");
      const media = document.createElement("div");
      media.style.height = "180px";
      body.append(media);
      const rows: { rowTop: number; scrollTop: number }[] = [];
      for (let frame = 0; frame < 20; frame++) {
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        );
        const row = scroller.querySelector(
          `[data-testid="message-row"][data-message-id="${heldId}"]`,
        ) as HTMLElement | null;
        if (!row) throw new Error("The held row unmounted");
        rows.push({
          rowTop: row.getBoundingClientRect().top,
          scrollTop: scroller.scrollTop,
        });
      }
      return rows;
    },
    { heldId: plan.heldId, aboveId: plan.aboveId },
  );

  const drift = Math.max(
    ...samples.map((sample) => Math.abs(sample.rowTop - before.rowTop)),
  );
  const shifted = samples[samples.length - 1].scrollTop - before.scrollTop;
  const detail = JSON.stringify({
    before,
    last: samples.at(-1),
    drift,
    shifted,
  });
  // The compensation path really ran: the timeline shifted for the growth.
  expect(
    shifted,
    `compensated for the growth above: ${detail}`,
  ).toBeGreaterThanOrEqual(150);
  // And the held row never visibly jumped.
  expect(
    drift,
    `the hovered row stayed in place: ${detail}`,
  ).toBeLessThanOrEqual(3);
});
