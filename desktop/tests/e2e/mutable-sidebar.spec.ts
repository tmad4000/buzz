import { expect, test } from "@playwright/test";
import { installMockBridge } from "../helpers/bridge";

test("a personal view can be created, saved, restored and removed", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await expect(page.getByTestId("chat-title")).toHaveText("general");
  await page.evaluate(() => {
    const native = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (command: string, args?: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    const original = native.invoke.bind(native);
    native.invoke = (command, args) => {
      if (command === "mutable_generate")
        return Promise.resolve(
          "function renderBuzz(){return '<h1>Personal decisions</h1>'}",
        );
      if (command === "mutable_render")
        return Promise.resolve("<h1>Personal decisions</h1>");
      return original(command, args);
    };
  });
  await page
    .getByRole("button", { name: "Customize Buzz", exact: true })
    .click();
  await page
    .getByLabel("What would you like to see?")
    .fill("Decisions in a matrix");
  await page.getByRole("button", { name: "Create temporary view" }).click();
  await expect(
    page
      .frameLocator('iframe[title="Decisions in a matrix"]')
      .getByRole("heading", { name: "Personal decisions" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save view", exact: true }).click();
  await page.getByRole("button", { name: "Back to original" }).click();
  await expect(page.getByLabel("Customize Buzz", { exact: true })).toHaveCount(
    0,
  );
  await page
    .getByRole("button", { name: "Customize Buzz", exact: true })
    .click();
  await expect(page.getByLabel("Views", { exact: true })).toHaveValue("");
  await page
    .getByLabel("Views", { exact: true })
    .selectOption({ label: "Decisions in a matrix" });
  await expect(
    page.getByRole("button", { name: "Remove from saved" }),
  ).toBeVisible();
  if (process.env.BUZZ_MUTABLE_TEST_SCREENSHOT)
    await page.screenshot({ path: process.env.BUZZ_MUTABLE_TEST_SCREENSHOT });
  await page.getByRole("button", { name: "Remove from saved" }).click();
  await page.getByRole("button", { name: "Back to original" }).click();
  await page
    .getByRole("button", { name: "Customize Buzz", exact: true })
    .click();
  await expect(
    page.locator("option").filter({ hasText: "Decisions in a matrix" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "App source", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Build personal app" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export contribution patch" }),
  ).toBeVisible();
});
