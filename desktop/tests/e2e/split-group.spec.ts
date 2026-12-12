import { expect, type Page, test } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";
import { waitForMockChannelHeadReady } from "../helpers/channelHeadReady";

// Mock fixture channel ids (see inline-more-replies.spec.ts).
const MOCK_GENERAL_ID = "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50";

// Split-in-place (buzz-split v1): the agent edits its original into part 1,
// then posts parts 2..N as replies to the original, tagged with their index.
const VIEWER = "deadbeef".repeat(8);
const AGENT = TEST_IDENTITIES.bob.pubkey;
const FOREIGN = TEST_IDENTITIES.charlie.pubkey;
const hex = (n: number) => n.toString(16).padStart(64, "0");

let tick = 0;
async function emit(page: Page, input: Record<string, unknown>) {
  tick += 1;
  return page.evaluate(
    (message) => {
      const emitter = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emitter) throw new Error("mock emitter is not installed");
      return emitter(message as Parameters<typeof emitter>[0]).id;
    },
    {
      channelName: "general",
      pubkey: AGENT,
      createdAt: Math.floor(Date.now() / 1_000) + 60 + tick,
      ...input,
    },
  );
}

const splitTag = (original: string, i: number, n: number) => [
  "buzz-split",
  "v1",
  original,
  String(i),
  String(n),
];

async function open(page: Page, channel: string) {
  await page.getByTestId(`channel-${channel}`).click();
  await expect(page.getByTestId("chat-title")).toHaveText(channel);
  await expect
    .poll(
      () =>
        page.evaluate(
          (name) =>
            window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
              channelName: name,
            }) ?? false,
          channel,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
}

/**
 * Bridge wire as built: part 1 is a kind 40003 whose tags are exactly
 * [h, e original] (no split tag); parts 2..N are plain kind 9 replies with
 * [h, e original "" reply, buzz-split v1 original i N], no p tags, all at the
 * edit's created_at second. Parts are posted in the given order.
 */
async function split(
  page: Page,
  original: string,
  at: number,
  parts: Array<{ i: number; n: number; text: string; id?: string }>,
  pubkey = AGENT,
) {
  await emit(page, {
    kind: 40003,
    content: "Part one of the answer",
    extraTags: [["e", original]],
    createdAt: at,
  });
  for (const part of parts)
    await emit(page, {
      id: part.id,
      content: part.text,
      parentEventId: original,
      createdAt: at,
      omitAuthorPTag: true,
      extraTags: [splitTag(original, part.i, part.n)],
      pubkey,
    });
}

test("split parts render contiguously after part 1 in index order; a foreign-signer part stays a reply", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await open(page, "general");
  await waitForMockChannelHeadReady(page, "general", MOCK_GENERAL_ID);
  const base = Math.floor(Date.now() / 1_000) + 30;
  const original = await emit(page, {
    id: hex(0x5_1000),
    content: "The whole long original answer",
    createdAt: base,
  });
  await emit(page, {
    content: "Someone else talks in between",
    pubkey: TEST_IDENTITIES.alice.pubkey,
    createdAt: base + 1,
  });
  // One shared second; posted 3 before 2, and part 2's id sorts after part
  // 3's, so only the index can put them in order.
  await split(page, original, base + 2, [
    { i: 3, n: 3, text: "Part three of the answer", id: hex(0x5_1003) },
    { i: 2, n: 3, text: "Part two of the answer", id: hex(0x5_1009) },
  ]);
  // Same tag and shape, signed by another key: not a part of this group.
  await emit(page, {
    content: "Foreign imitation part",
    pubkey: FOREIGN,
    parentEventId: original,
    createdAt: base + 2,
    omitAuthorPTag: true,
    extraTags: [splitTag(original, 2, 3)],
  });

  const group = page.locator(
    `[data-testid="split-group"][data-split-original-id="${original}"]`,
  );
  await expect(group.getByTestId("split-part")).toHaveCount(2);
  await expect(group.getByTestId("split-part")).toHaveText([
    /Part two of the answer/,
    /Part three of the answer/,
  ]);
  await expect(group).not.toContainText("Foreign imitation part");
  // Complete group: no visible gap label.
  await expect(group.getByTestId("split-part-label").first()).toHaveClass(
    /sr-only/,
  );

  // Document (and therefore keyboard and screen-reader) order of the rows.
  const order = await page
    .getByTestId("message-row")
    .evaluateAll((rows) =>
      rows.map((row) => row.textContent ?? "").filter(Boolean),
    );
  const at = (text: string) => order.findIndex((row) => row.includes(text));
  expect(at("Part one of the answer")).toBeGreaterThanOrEqual(0);
  expect(at("Part two of the answer")).toBe(at("Part one of the answer") + 1);
  expect(at("Part three of the answer")).toBe(at("Part two of the answer") + 1);
  expect(at("Someone else talks in between")).toBeGreaterThan(
    at("Part three of the answer"),
  );
  await expect(page.getByText("The whole long original answer")).toHaveCount(0);
  // The foreign part is the only reply the thread summary counts, and it
  // renders as an ordinary reply once the inline thread is open.
  const summary = page.locator(
    `[data-testid="message-thread-summary"][data-thread-head-id="${original}"]`,
  );
  await expect(summary).toContainText("1 reply");
  // Only the foreign reply is new; the two accepted parts are not (3 if they were).
  await expect(summary).toContainText("1 new");
  const inline = page.locator(
    `[data-testid="inline-thread"][data-thread-head-id="${original}"]`,
  );
  if ((await inline.count()) === 0) await summary.click();
  await expect(inline.getByText("Foreign imitation part")).toBeVisible();
  await expect(
    inline
      .locator("[data-testid=split-group]")
      .getByText("Foreign imitation part"),
  ).toHaveCount(0);
});

test("split parts never bump unread in a thread the viewer takes part in", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await open(page, "general");
  await waitForMockChannelHeadReady(page, "general", MOCK_GENERAL_ID);
  const original = await emit(page, {
    id: hex(0x5_2000),
    content: "Original answer to be split",
  });
  // The viewer replies, so later replies in this thread would notify.
  await emit(page, {
    content: "Viewer joins the thread",
    parentEventId: original,
    pubkey: VIEWER,
  });
  await expect(page.getByText("Original answer to be split")).toBeVisible();
  await page.getByTestId("channel-mark-read").click();
  await expect(page.getByTestId("message-unread-divider")).toHaveCount(0);
  await open(page, "random");
  const general = page.getByTestId("channel-general");
  await expect(general).not.toHaveCSS("font-weight", "700");

  const now = Math.floor(Date.now() / 1_000) + 120;
  await split(page, original, now, [
    { i: 2, n: 3, text: "Split part two" },
    { i: 3, n: 3, text: "Split part three" },
  ]);
  // Give the live unread pipeline time to (wrongly) react.
  await page.waitForTimeout(1_500);
  await expect(general).not.toHaveCSS("font-weight", "700");

  // Control: an ordinary reply from the same agent in the same thread does
  // mark the channel unread, so the check above is falsifiable.
  await emit(page, {
    content: "An ordinary agent reply",
    parentEventId: original,
    createdAt: now + 2,
  });
  await expect(general).toHaveCSS("font-weight", "700");
});
