import { expect, type Page, test } from "@playwright/test";
import { waitForAnimations } from "../helpers/animations";
import { installMockBridge } from "../helpers/bridge";

const screenshot =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRSsAAAAASUVORK5CYII=";

async function openCustomizeBuzz(page: Page) {
  await page.getByTestId("open-settings").click();
  await page.getByRole("menuitem", { name: "Customize Buzz…" }).click();
  return page.getByRole("complementary", { name: "Customize Buzz" });
}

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
  await expect(page.locator(".mutable-tab")).toHaveCount(0);
  await openCustomizeBuzz(page);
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
  await expect(page.getByRole("complementary", { name: "Customize Buzz" })).toHaveCount(
    0,
  );
  await openCustomizeBuzz(page);
  await expect(page.getByLabel("Views", { exact: true })).toHaveValue("");
  await page
    .getByLabel("Views", { exact: true })
    .selectOption({ label: "Decisions in a matrix" });
  await expect(
    page.getByRole("button", { name: "Remove from saved" }),
  ).toBeVisible();
  if (process.env.BUZZ_MUTABLE_TEST_SCREENSHOT) {
    await waitForAnimations(page);
    await page.screenshot({ path: process.env.BUZZ_MUTABLE_TEST_SCREENSHOT });
  }
  await page.getByRole("button", { name: "Remove from saved" }).click();
  await page.getByRole("button", { name: "Back to original" }).click();
  await openCustomizeBuzz(page);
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

test("screenshot paste and selection reach both Codex entry points", async ({
  page,
}) => {
  const calls: { command: string; args: unknown }[] = [];
  await page.exposeFunction(
    "recordCustomization",
    (command: string, args: unknown) => {
      calls.push({ command, args });
    },
  );
  await installMockBridge(page);
  await page.goto("/");
  await expect(page.getByTestId("open-settings")).toBeVisible();
  await page.evaluate(() => {
    const native = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (command: string, args?: unknown) => Promise<unknown>;
      };
      recordCustomization: (command: string, args: unknown) => Promise<void>;
    };
    const invoke = native.__TAURI_INTERNALS__.invoke.bind(
      native.__TAURI_INTERNALS__,
    );
    native.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === "mutable_generate" || command === "mutable_source") {
        await native.recordCustomization(command, args);
        return "function renderBuzz(){return '<p>Screenshot reference</p>'}";
      }
      if (command === "mutable_render") return "<p>Screenshot reference</p>";
      return invoke(command, args);
    };
  });
  const panel = await openCustomizeBuzz(page);
  const prompt = panel.getByRole("textbox");
  await expect(prompt).toBeFocused();
  await prompt.fill("Use this layout");
  await prompt.evaluate((input, image) => {
    const clipboardData = new DataTransfer();
    const bytes = Uint8Array.from(atob(image), (byte) => byte.charCodeAt(0));
    clipboardData.items.add(
      new File([bytes], "Pasted screenshot.png", { type: "image/png" }),
    );
    input.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }),
    );
  }, screenshot);
  await expect(panel.getByText("Pasted screenshot.png")).toBeVisible();
  await panel.getByRole("button", { name: "Create temporary view" }).click();
  await expect
    .poll(() => calls[0])
    .toEqual({
      command: "mutable_generate",
      args: { prompt: "Use this layout", previous: "", images: [screenshot] },
    });
  await expect(
    panel
      .getByRole("list", { name: "Attached screenshots" })
      .getByRole("button"),
  ).toBeEnabled();
  await panel
    .getByRole("button", { name: "Remove screenshot 1: Pasted screenshot.png" })
    .click();
  await panel.getByRole("button", { name: "App source", exact: true }).click();
  await panel.getByLabel("Screenshots", { exact: true }).setInputFiles({
    name: "Reference.png",
    mimeType: "image/png",
    buffer: Buffer.from(screenshot, "base64"),
  });
  await expect(panel.getByText("Reference.png")).toBeVisible();
  await panel.getByRole("button", { name: "Open coding session" }).click();
  await expect
    .poll(() => calls[1])
    .toEqual({
      command: "mutable_source",
      args: { prompt: "Use this layout", action: "edit", images: [screenshot] },
    });
  await prompt.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(page.getByTestId("open-settings")).toBeFocused();
});


test("the toolbar pencil opens Customize Buzz and gets focus back on Escape", async ({ page }) => {
  await installMockBridge(page);
  await page.goto("/");
  const pencil = page.getByRole("button", { name: "Customize Buzz", exact: true });
  await pencil.click();
  const panel = page.getByRole("complementary", { name: "Customize Buzz" });
  await expect(panel.getByLabel("What would you like to see?")).toBeFocused();
  await panel.getByRole("button", { name: "App source" }).click();
  await expect(panel.getByLabel("What should Buzz do differently?")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(pencil).toBeFocused();
});
