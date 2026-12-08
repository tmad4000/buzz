import { expect, test } from "@playwright/test";
import { installMockBridge } from "../helpers/bridge";

// The timeline's bottom spacer follows the composer overlay's height, so every
// frame the overlay changes height moves the messages above it. Accepting a
// send must settle that in a single step: a multi-frame collapse keeps the
// last message (and its hover actions) moving while the user reaches for it.
test("accepting a held send settles the composer overlay in one layout step", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  const overlay = page.getByTestId("channel-composer-overlay");
  const editor = overlay.getByTestId("message-input");
  const queued = overlay.getByRole("article", { name: "Queued message" });

  await page.evaluate(() => window.__BUZZ_E2E_HOLD_OUTBOX_PUBLISH__?.(true));
  await editor.fill("Held send whose acceptance must not animate the layout");
  await editor.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.__BUZZ_E2E_HELD_OUTBOX_PUBLISHES__?.()),
    )
    .toBe(1);
  await expect(queued).toBeVisible();
  await expect(queued).toHaveAttribute("data-outbox-presentation", "slim");
  const before = await overlay.evaluate(
    (node) => node.getBoundingClientRect().height,
  );

  // Sample every frame from release until well after any transition ends, and
  // record every transition that starts (frame-rate independent).
  const { samples, transitions } = await overlay.evaluate(async (node) => {
    const transitions: string[] = [];
    const onRun = (event: TransitionEvent) =>
      transitions.push(event.propertyName);
    node.addEventListener("transitionrun", onRun);
    const release = (
      window as unknown as {
        __BUZZ_E2E_HOLD_OUTBOX_PUBLISH__?: (hold: boolean) => unknown;
      }
    ).__BUZZ_E2E_HOLD_OUTBOX_PUBLISH__;
    const heights: number[] = [];
    release?.(false);
    for (let frame = 0; frame < 90; frame++) {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      heights.push(Math.round(node.getBoundingClientRect().height * 2) / 2);
    }
    node.removeEventListener("transitionrun", onRun);
    return { samples: heights, transitions };
  });

  // Nothing in the overlay may animate a property that changes its height.
  expect(
    transitions.filter((name) =>
      /^(height|min-height|max-height|grid-template-rows|padding|margin|flex-basis|top|bottom)/.test(
        name,
      ),
    ),
  ).toEqual([]);

  await expect(queued).toHaveCount(0);
  const after = samples.at(-1) ?? before;
  expect(after).toBeLessThan(before);
  const steps = samples.filter(
    (height, index) => height !== (index === 0 ? before : samples[index - 1]),
  );
  // One drop from "row shown" to "row gone"; no intermediate heights.
  expect(steps, JSON.stringify({ before, samples })).toEqual([after]);
});
