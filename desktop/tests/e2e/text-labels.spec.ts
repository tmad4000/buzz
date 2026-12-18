import fs from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

// The mock identity (viewer) authors the labelled message.
const VIEWER = "deadbeef".repeat(8);
// The configured bridge identity, read from the production module (no new literal).
const BRIDGE = (() => {
  const source = fs.readFileSync(
    path.join(
      import.meta.dirname,
      "../../src/features/messages/lib/bridgeStatusCard.ts",
    ),
    "utf8",
  );
  const match = /BRIDGE_STATUS_SIGNER =\s*"([0-9a-f]{64})"/.exec(source);
  if (!match) throw new Error("bridge signer not found");
  return match[1];
})();
const shots =
  process.env.BUZZ_TEXT_LABEL_SCREENSHOTS ?? "test-results/text-labels";
fs.mkdirSync(shots, { recursive: true });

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

const textLabel = (
  page: Page,
  pubkey: string,
  target: string,
  text: string,
  code = "bridge.needs_ok",
  severity = "blocked",
) =>
  emit(page, {
    kind: 7,
    pubkey,
    content: text,
    extraTags: [
      ["e", target],
      ["buzz:label", "1", code, severity],
    ],
  });

const markers = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(
    (pubkey) =>
      JSON.parse(
        localStorage.getItem(`buzz.channel-read-state.v2:${pubkey}`) ?? "{}",
      ),
    VIEWER,
  );

test("trusted labels render as chips; untrusted are ignored; clear works; read state is untouched", async ({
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

  const target = await emit(page, {
    content: "Deploy the preview to staging?",
    pubkey: VIEWER,
  });
  const row = page
    .getByTestId("message-row")
    .filter({ hasText: "Deploy the preview to staging?" })
    .last();
  await expect(row).toBeVisible();
  await page.getByTestId("channel-mark-read").click();
  await expect(page.getByTestId("message-unread-divider")).toHaveCount(0);
  // Wait for the explicit Mark read to persist before taking the baseline.
  const initial = await markers(page);
  await expect
    .poll(async () => JSON.stringify(await markers(page)), { timeout: 10_000 })
    .not.toBe(JSON.stringify(initial));
  await page.waitForTimeout(1_000);
  const before = await markers(page);

  const bridgeLabel = await textLabel(page, BRIDGE, target.id, "Needs your OK");
  await textLabel(
    page,
    TEST_IDENTITIES.alice.pubkey,
    target.id,
    "Rejected by system",
  );
  await emit(page, {
    kind: 7,
    pubkey: TEST_IDENTITIES.alice.pubkey,
    content: "👍",
    extraTags: [["e", target.id]],
  });

  const chip = row.getByTestId("message-text-label");
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute(
    "aria-label",
    "Needs you: Needs your OK · Bridge",
  );
  await expect(chip).toHaveAttribute("role", "status");
  // The ordinary emoji reaction is unchanged; no label shows as a pill.
  await expect(
    row.getByRole("button", { name: "Toggle 👍 reaction" }),
  ).toBeVisible();
  await expect(row.getByText("Rejected by system")).toHaveCount(0);
  await expect(row.getByText("Needs your OK", { exact: true })).toHaveCount(1);
  await row.screenshot({ path: `${shots}/01-trusted-label.png` });

  // A non-signer deletion has no authority over the bridge's label.
  await emit(page, {
    kind: 5,
    pubkey: TEST_IDENTITIES.alice.pubkey,
    content: "",
    extraTags: [["e", bridgeLabel.id]],
  });
  await page.waitForTimeout(500);
  await expect(chip).toHaveCount(1);

  // Nothing above marked anything read or unread.
  expect(await markers(page)).toEqual(before);
  await expect(page.getByTestId("message-unread-divider")).toHaveCount(0);
  await expect(page.getByTestId("channel-general")).not.toHaveCSS(
    "font-weight",
    "700",
  );

  // The same signer's exact-id kind 5 clears it.
  await emit(page, {
    kind: 5,
    pubkey: BRIDGE,
    content: "",
    extraTags: [["e", bridgeLabel.id]],
  });
  await expect(row.getByTestId("message-text-label")).toHaveCount(0);
  await expect(row).toBeVisible();
  expect(await markers(page)).toEqual(before);
});
