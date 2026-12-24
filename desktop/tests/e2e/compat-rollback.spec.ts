import { expect, test } from "@playwright/test";

import {
  bootHydration,
  type CompatRelease,
  coldLaunch,
  distAvailable,
  exportStore,
  heads,
  openChannel,
  type Store,
  unreadMap,
  visitWithMarkers,
} from "../helpers/compatDists";

// ROLLBACK. 12.4 writes the store (visits, hovers, an edit, a mark-read), the
// store is exported, and the 12.3 and 12.2 dists are each cold-launched on it.
// Neither may crash or lose data, and both must show the channels and unread
// state that 12.4 shows on that same store, with the same heads hydrated.
//
// Mock-bridge scope as in compat-upgrade-boot-hydration.spec.ts: localStorage
// head cache and read state; the relay is reseeded each launch; no offline
// cache; no native SQLite.

// general is the launch channel (its head predates the markers); it carries
// the edit and the mark-read instead.
const VISITED = ["random", "engineering", "deep-history"] as const;
/** Hovered (intent prefetch) but never opened in 12.4. */
const HOVERED = ["agents"] as const;
const CHANNELS = ["general", ...VISITED, ...HOVERED] as const;
const SENT = "compat message from 12.4";
const EDITED = " (edited by 12.4)";

test.describe.configure({ mode: "serial", timeout: 300_000 });
test.skip(!distAvailable("12.4"), "needs the 12.4 dist");

let store124: Store;

test("12.4 writes a store: visits, hovers, an edit, a mark-read", async ({
  browser,
}) => {
  const launch = await coldLaunch(browser, "12.4");
  const { page } = launch;
  try {
    await visitWithMarkers(page, VISITED);
    for (const channel of HOVERED) {
      await page.getByTestId(`channel-${channel}`).hover();
      await page.waitForTimeout(800);
    }
    await page.mouse.move(0, 0);

    await openChannel(page, "general");
    const input = page.getByTestId("message-input");
    await input.click();
    await input.pressSequentially(SENT);
    await page.getByTestId("send-message").click();
    const row = page
      .getByTestId("message-row")
      .filter({ hasText: SENT })
      .last();
    await expect(row).toBeVisible();
    await row.hover();
    await row.getByLabel("More actions").click();
    await page.getByRole("menuitem", { name: "Edit message" }).click();
    await expect(page.getByTestId("edit-target")).toBeVisible();
    await input.click();
    await input.pressSequentially(EDITED);
    await page.getByTestId("send-message").click();
    await expect(row).toContainText(EDITED);
    const markRead = page.getByTestId("channel-mark-read");
    if (await markRead.isVisible()) await markRead.click();
    await openChannel(page, "random");

    await expect
      .poll(async () => heads(await exportStore(page)).length, {
        timeout: 20_000,
      })
      .toBeGreaterThanOrEqual(VISITED.length);
    store124 = await exportStore(page);
    expect(launch.pageErrors).toEqual([]);
  } finally {
    await launch.close();
  }
});

async function observe(
  browser: Parameters<typeof coldLaunch>[0],
  release: CompatRelease,
) {
  const launch = await coldLaunch(browser, release, {
    store: store124,
    mock: { channelHeadDelayMs: 5_000 },
  });
  try {
    const sidebar = await Promise.all(
      CHANNELS.map((channel) =>
        launch.page.getByTestId(`channel-${channel}`).isVisible(),
      ),
    );
    const unread = await unreadMap(launch.page, CHANNELS);
    const painted = await bootHydration(launch.page, VISITED);
    const after = heads(await exportStore(launch.page));
    return { sidebar, unread, painted, after, pageErrors: launch.pageErrors };
  } finally {
    await launch.close();
  }
}

test("12.3 and 12.2 cold-launch on the 12.4 store: no crash, nothing lost, same state", async ({
  browser,
}) => {
  expect(store124, "the 12.4 store was written").toBeTruthy();
  const written = heads(store124);
  const reference = await observe(browser, "12.4");
  expect(reference.pageErrors).toEqual([]);
  expect(reference.sidebar.every(Boolean)).toBe(true);
  expect(reference.unread.general, "general was marked read").toBe(false);
  // Which visited channels hydrate is 12.4's own behaviour (see
  // compat-visit-after-hover-head.spec.ts); here the older releases must
  // match it on the same store.
  expect(
    Object.values(reference.painted).some(Boolean),
    "some visited channel hydrates from its head",
  ).toBe(true);

  const releases = (["12.3", "12.2"] as const).filter(distAvailable);
  test.skip(releases.length === 0, "needs BUZZ_COMPAT_DIST_123 or _122");
  for (const release of releases) {
    const run = await observe(browser, release);
    expect(run.pageErrors, `${release} page errors`).toEqual([]);
    expect(run.sidebar, `${release} sidebar`).toEqual(reference.sidebar);
    expect(run.unread, `${release} unread`).toEqual(reference.unread);
    expect(run.painted, `${release} hydrated heads`).toEqual(reference.painted);
    const kept = new Set(run.after.map((entry) => entry.channelId));
    for (const entry of written)
      expect(
        kept.has(entry.channelId),
        `${release} kept ${entry.channelId}`,
      ).toBe(true);
    test.info().annotations.push({
      type: release,
      description: `ok: ${written.length} heads kept, unread ${JSON.stringify(run.unread)}`,
    });
  }
});
