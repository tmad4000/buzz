import { expect, type Page, test } from "@playwright/test";

import {
  coldLaunch,
  distAvailable,
  exportStore,
  headMarker,
  heads,
  waitForLive,
} from "../helpers/compatDists";

// Every channel the user opens saves its head (native head cache; offline
// cache off), as 12.3 does. A real click hovers first: on the session's
// first switch the timeline mounts only after its chunks load, so the
// hover's intent prefetch lands before the visit observes the query. That
// visit must still leave a saved head, or the next cold launch has nothing
// to paint for it.

const VISITED = ["random", "engineering", "deep-history"] as const;

/** 12.4 ships with hover prefetch off (CHANNEL_HOVER_PREFETCH_ENABLED), so
 *  a click is a plain visit there too; 12.5 turns this back on. */
const PREFETCH_ON_HOVER_124 = false;

const windowFetches = (page: Page) =>
  page.evaluate(
    () =>
      (window.__BUZZ_E2E_COMMAND_LOG__ ?? []).filter(
        (entry) => entry.command === "get_channel_window",
      ).length,
  );

/**
 * Force the race. Hover the row and, where the build prefetches on hover
 * (12.4), click once that prefetch's window fetch is issued. The first
 * switch's ChannelScreen chunk is held (route below), so the prefetch lands
 * before the timeline mounts and observes the query.
 */
async function hoverThenClick(
  page: Page,
  channel: string,
  prefetches: boolean,
) {
  const before = await windowFetches(page);
  await page.getByTestId(`channel-${channel}`).hover();
  if (prefetches)
    await expect
      .poll(() => windowFetches(page), { timeout: 10_000 })
      .toBeGreaterThan(before);
  await page.getByTestId(`channel-${channel}`).click();
  await expect(page.getByTestId("chat-title")).toHaveText(channel);
}

test.describe.configure({ timeout: 120_000 });

for (const release of ["12.3", "12.4"] as const) {
  test(`${release}: every channel opened by a click saves its head`, async ({
    browser,
  }) => {
    test.skip(!distAvailable(release), `needs the ${release} dist`);
    const launch = await coldLaunch(browser, release);
    try {
      const { page } = launch;
      // Hold the lazily loaded channel screen on the session's first switch.
      await page.route("**/assets/ChannelScreen-*.js", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        await route.continue();
      });
      await page.waitForFunction(
        () => typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function",
      );
      for (const channel of VISITED)
        await page.evaluate(
          ({ channelName, content }) =>
            window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__?.({ channelName, content }),
          { channelName: channel, content: headMarker(channel) },
        );
      for (const channel of VISITED) {
        await hoverThenClick(
          page,
          channel,
          release !== "12.3" && PREFETCH_ON_HOVER_124,
        );
        await waitForLive(page, channel);
        await expect(page.getByText(headMarker(channel))).toBeVisible();
      }
      await expect
        .poll(
          async () => {
            const saved = heads(await exportStore(launch.page));
            return VISITED.filter((channel) =>
              saved.some((entry) =>
                JSON.stringify(entry.events).includes(headMarker(channel)),
              ),
            );
          },
          { timeout: 10_000 },
        )
        .toEqual([...VISITED]);
      expect(launch.pageErrors).toEqual([]);
    } finally {
      await launch.close();
    }
  });
}
