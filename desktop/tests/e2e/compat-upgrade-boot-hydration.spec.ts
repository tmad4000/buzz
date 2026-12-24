import { expect, test } from "@playwright/test";

import {
  bootHydration,
  coldLaunch,
  distAvailable,
  exportStore,
  headKey,
  headMarker,
  heads,
  openChannel,
  type Store,
  unreadMap,
  visitWithMarkers,
} from "../helpers/compatDists";

// 12.3 → 12.4 UPGRADE. The store is written by the 12.3 dist itself, so it is
// exactly the format 12.3 writes. Only lastVisitedAt is aged, and entries are
// cloned, so that the boot-hydration cap (12) has to choose. Then a cold 12.4
// launch must show the same sidebar and unread state as 12.3 on that store,
// hydrate the same channels, show no saved head as current once the relay
// answers, and lose nothing.
//
// Mock-bridge scope: the channel-head cache and read state persist in
// localStorage, the relay is reseeded on every launch, and the offline cache
// (offline_cache_*) is not mocked. Native SQLite storage is not exercised.

// general is excluded: the app opens it at launch, so its head is saved
// before any marker exists.
const VISITED = ["random", "engineering", "agents", "deep-history"] as const;
/** Aged past the clones below, so a 12-entry boot hydration leaves them out. */
const OLD = ["engineering", "agents"] as const;
const READ = ["random"] as const;
const DAY = 24 * 60 * 60;

test.describe.configure({ mode: "serial", timeout: 300_000 });
test.skip(
  !distAvailable("12.3") || !distAvailable("12.4"),
  "needs BUZZ_COMPAT_DIST_123 and the 12.4 dist",
);

let store123: Store;

test("12.3 writes a store: visited heads, read and unread channels", async ({
  browser,
}) => {
  const launch = await coldLaunch(browser, "12.3");
  const { page } = launch;
  try {
    await visitWithMarkers(page, VISITED);
    // Whatever this launch shows as unread in these, mark read: read state
    // is part of the store under test.
    for (const channel of READ) {
      await openChannel(page, channel);
      const markRead = page.getByTestId("channel-mark-read");
      if (await markRead.isVisible()) await markRead.click();
    }
    await openChannel(page, "general");
    await expect
      .poll(
        async () =>
          heads(await exportStore(page)).map((entry) => entry.channelId).length,
        { timeout: 20_000 },
      )
      .toBeGreaterThanOrEqual(VISITED.length);
    const written = await exportStore(page);
    expect(launch.pageErrors).toEqual([]);

    // Age two channels well past everything else, and clone a recent entry
    // into channels this sidebar does not have, so the cap must choose.
    const key = headKey(written);
    const entries = heads(written);
    // Each visited head holds that channel's marker row.
    const channelIdOf = Object.fromEntries(
      VISITED.map((name) => [
        name,
        entries.find((entry) =>
          JSON.stringify(entry.events).includes(headMarker(name)),
        )?.channelId ?? null,
      ]),
    );
    expect(
      Object.values(channelIdOf).filter(Boolean),
      "every visited channel has a saved head",
    ).toHaveLength(VISITED.length);
    const now = Math.floor(Date.now() / 1_000);
    const oldIds = new Set(OLD.map((name) => channelIdOf[name] as string));
    const aged = entries.map((entry) =>
      oldIds.has(entry.channelId)
        ? { ...entry, savedAt: now - 30 * DAY, lastVisitedAt: now - 30 * DAY }
        : entry,
    );
    const template = aged.find((entry) => !oldIds.has(entry.channelId));
    expect(template).toBeTruthy();
    const clones = Array.from(
      { length: Math.max(0, 14 - aged.length) },
      (_, index) => ({
        ...template!,
        channelId: `compat-absent-${index}`,
        savedAt: now - DAY,
        lastVisitedAt: now - DAY,
      }),
    );
    store123 = {
      ...written,
      [key]: JSON.stringify(
        [...aged, ...clones].sort((a, b) => b.lastVisitedAt - a.lastVisitedAt),
      ),
    };
    test.info().annotations.push({
      type: "store",
      description: `${aged.length} 12.3 heads (${oldIds.size} aged), ${clones.length} clones`,
    });
  } finally {
    await launch.close();
  }
});

async function observe(
  browser: Parameters<typeof coldLaunch>[0],
  release: "12.3" | "12.4",
) {
  const launch = await coldLaunch(browser, release, {
    store: store123,
    mock: { channelHeadDelayMs: 5_000 },
  });
  try {
    const unread = await unreadMap(launch.page, VISITED);
    const painted = await bootHydration(launch.page, VISITED);
    const after = heads(await exportStore(launch.page));
    return { unread, painted, after, pageErrors: launch.pageErrors };
  } finally {
    await launch.close();
  }
}

test("a cold 12.4 launch on the 12.3 store matches 12.3 and loses nothing", async ({
  browser,
}) => {
  expect(store123, "the 12.3 store was written").toBeTruthy();
  const seeded = heads(store123);
  const on123 = await observe(browser, "12.3");
  const on124 = await observe(browser, "12.4");

  for (const [release, run] of [
    ["12.3", on123],
    ["12.4", on124],
  ] as const) {
    expect(run.pageErrors).toEqual([]);
    for (const channel of READ)
      expect(
        run.unread[channel],
        `${release}: ${channel} was marked read`,
      ).toBe(false);
    for (const channel of VISITED)
      expect(
        run.painted[channel],
        `${release}: ${channel} painted from its head`,
      ).toBe(!(OLD as readonly string[]).includes(channel));
    // Nothing lost: every seeded entry is still there (visits only refresh).
    const kept = new Set(run.after.map((entry) => entry.channelId));
    for (const entry of seeded)
      expect(
        kept.has(entry.channelId),
        `${release}: ${entry.channelId} kept`,
      ).toBe(true);
  }
  // The relay is reseeded each launch, so "unread correct" is: 12.4 shows
  // what 12.3 shows on the same store.
  expect(on124.unread).toEqual(on123.unread);
  test.info().annotations.push({
    type: "observed",
    description: JSON.stringify({
      unread: on124.unread,
      painted: on124.painted,
    }),
  });
  expect(on124.painted).toEqual(on123.painted);
});

test("on the 12.3 store, a 12.4 hover neither saves nor re-dates a head", async ({
  browser,
}) => {
  const hovered = "engineering";
  const seeded = heads(store123).find((entry) =>
    JSON.stringify(entry.events).includes(headMarker(hovered)),
  );
  expect(seeded, `${hovered} has a 12.3 head`).toBeTruthy();
  const launch = await coldLaunch(browser, "12.4", { store: store123 });
  const { page } = launch;
  try {
    // (The launch channel's own visit re-saves its head; only the hovered
    // channel's entry is under test.)
    await page.getByTestId(`channel-${hovered}`).hover();
    await page.waitForTimeout(2_500);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
    const after = heads(await exportStore(page)).find(
      (entry) => entry.channelId === seeded?.channelId,
    );
    expect(after, "the hovered channel's saved head is unchanged").toEqual(
      seeded,
    );
    expect(launch.pageErrors).toEqual([]);
  } finally {
    await launch.close();
  }
});
