import { expect, test } from "@playwright/test";

import { installMockBridge } from "../helpers/bridge";

// QuickLine ships with one destination, Paseo P2. The mock relay is not the
// bridge relay, so the line opens but cannot publish anywhere.
test.describe("global QuickLine", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test.beforeEach(async ({ page }) => {
    await installMockBridge(page);
    await page.goto("/");
    await expect(page.getByTestId("home-inbox-list")).toBeVisible();
  });

  test("the shortcut opens a P2-only line that never publishes off the bridge relay", async ({
    page,
  }) => {
    const trigger = page.getByTestId("quick-line-trigger");
    await expect(trigger).toBeVisible();
    await page.locator("body").click({ position: { x: 640, y: 700 } });
    await page.keyboard.press("Control+Shift+J");
    const form = page.getByRole("form", { name: "QuickLine" });
    await expect(form).toBeVisible();
    await expect(page.getByTestId("quick-line-destination")).toHaveText(
      "Paseo P2",
    );
    await expect(form.getByLabel(/Switch destination/)).toHaveCount(0);
    await expect(form).not.toContainText("Tab switches destination");
    await expect(form).toContainText("This destination is not available");
    const input = form.getByLabel("QuickLine message");
    await input.fill("hello");
    await input.press("Tab");
    await expect(page.getByTestId("quick-line-destination")).toHaveText(
      "Paseo P2",
    );
    await expect(form.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
