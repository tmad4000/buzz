import { expect, type Page, test } from "@playwright/test";

import { installMockBridge } from "../helpers/bridge";

/**
 * Channel-switch latency (Jacob 2026-12-23: "When I click between channels in
 * Buzz, it's so laggy to load stuff ... It should just be instant.").
 *
 * Every switch is timed in-page, from the sidebar click to:
 *   titleMs     the switch commit (the header shows the target channel);
 *   firstRowMs  the first frame with a visible row of the TARGET channel;
 *   fullMs      the target's newest-window relay fetch has settled, no
 *               deferred render is pending, the real list has taken over from
 *               any painted copy, and scrollTop held for 3 frames.
 *
 * "Visible row" means a real target row with no hidden/transparent ancestor,
 * or the channel's painted copy (re-entry paints the copy of what the reader
 * last saw while the real list mounts underneath).
 *
 * BUDGET: a cached channel's rows paint within CACHED_FIRST_PAINT_BUDGET_MS of
 * the switch commit (title->firstRow). Click->title is the app-shell's
 * navigation render, the same for every channel and out of this budget; it is
 * logged on every CHSWITCH line so a regression there stays visible.
 *
 * The relay round-trip is real-world sized (RELAY_MS on every newest-window
 * fetch), so a switch that waits for the relay before painting shows it.
 *
 * Scenarios, A = deep-history, B = random:
 *   fresh   re-enter A within React Query's staleTime;
 *   stale   re-enter A after its cache went stale (the everyday case: any
 *           channel not opened in the last 5 minutes). Before this fix the
 *           loading latch held the skeleton over the cached rows until the
 *           relay answered;
 *   hover   A's cache was evicted (cold), the pointer rests on its sidebar row
 *           before the click (prefetch on hover).
 */

const RELAY_MS = 400;
const CACHED_FIRST_PAINT_BUDGET_MS = 50;
const A = { testId: "channel-deep-history", title: "deep-history" };
const B = { testId: "channel-random", title: "random" };
const A_ROW = '[data-message-id^="mock-deep-history-"]';

type Sample = { titleMs: number; firstRowMs: number; fullMs: number };

async function channelIdFor(page: Page, testId: string): Promise<string> {
  const id = await page.getByTestId(testId).getAttribute("data-channel-id");
  if (!id) throw new Error(`no data-channel-id on ${testId}`);
  return id;
}

/** The switch is fully done: relay window settled, no deferred render or
 *  painted copy pending, and the reader resting at the live bottom. */
async function settle(page: Page, title: string) {
  await expect(page.getByTestId("chat-title")).toHaveText(title);
  // A loading skeleton also sits at the bottom. Only deep-history has rows;
  // the empty random channel settles on its introduction instead.
  const readySelector =
    title === A.title ? A_ROW : '[data-testid="message-channel-intro"]';
  await expect
    .poll(() =>
      page.evaluate((selector) => {
        const scroller = document.querySelector<HTMLElement>(
          '[data-testid="message-timeline"]',
        );
        return (
          ((window as unknown as { __CHANNEL_WINDOW_INFLIGHT__?: number })
            .__CHANNEL_WINDOW_INFLIGHT__ ?? 0) === 0 &&
          document.querySelector('[data-render-pending="true"]') === null &&
          document.querySelector("[data-paint-snapshot]") === null &&
          scroller !== null &&
          scroller.querySelector(selector) !== null &&
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <=
            32
        );
      }, readySelector),
    )
    .toBe(true);
}

/** Click and poll every frame, all in-page, so CDP latency never pollutes. */
async function measureSwitch(
  page: Page,
  target: { testId: string; title: string },
  rowSelector: string,
): Promise<Sample> {
  return page.evaluate(
    async ({ testId, title, rowSelector: selector }) => {
      const link = document.querySelector<HTMLElement>(
        `[data-testid="${testId}"]`,
      );
      if (!link) throw new Error(`missing sidebar link ${testId}`);
      const probe = window as unknown as {
        __CHANNEL_WINDOW_INFLIGHT__?: number;
      };
      // A painted copy of the channel (closed shadow root, so only its host
      // is observable) or a real target row that nothing hides.
      const visibleRow = () => {
        if (document.querySelector('[data-paint-snapshot="painted"]')) {
          return true;
        }
        const timeline = document.querySelector(
          '[data-testid="message-timeline"]',
        );
        if (!timeline) return false;
        const bounds = timeline.getBoundingClientRect();
        for (const row of document.querySelectorAll<HTMLElement>(selector)) {
          const rect = row.getBoundingClientRect();
          if (rect.height === 0) continue;
          if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
          let hidden = false;
          for (
            let node: HTMLElement | null = row;
            node;
            node = node.parentElement
          ) {
            const style = getComputedStyle(node);
            if (style.visibility === "hidden" || style.opacity === "0") {
              hidden = true;
              break;
            }
          }
          if (!hidden) return true;
        }
        return false;
      };
      const start = performance.now();
      link.click();
      let titleMs = -1;
      let firstRowMs = -1;
      let sawFetch = false;
      let lastTop = -1;
      let stableFrames = 0;
      return await new Promise<{
        titleMs: number;
        firstRowMs: number;
        fullMs: number;
      }>((resolve, reject) => {
        const check = () => {
          const now = performance.now();
          const titled =
            document.querySelector('[data-testid="chat-title"]')
              ?.textContent === title;
          if (titleMs < 0 && titled) titleMs = now - start;
          if (firstRowMs < 0 && titled && visibleRow()) {
            firstRowMs = now - start;
          }
          const inflight = probe.__CHANNEL_WINDOW_INFLIGHT__ ?? 0;
          if (inflight > 0) sawFetch = true;
          const scroller = document.querySelector<HTMLElement>(
            '[data-testid="message-timeline"]',
          );
          const top = scroller?.scrollTop ?? -1;
          stableFrames = top === lastTop ? stableFrames + 1 : 0;
          lastTop = top;
          const done =
            firstRowMs >= 0 &&
            sawFetch &&
            inflight === 0 &&
            document.querySelector('[data-render-pending="true"]') === null &&
            document.querySelector("[data-paint-snapshot]") === null &&
            stableFrames >= 3;
          if (done) {
            resolve({ titleMs, firstRowMs, fullMs: now - start });
            return;
          }
          if (now - start > 20_000) {
            reject(
              new Error(
                `switch to ${title} timed out (firstRow ${firstRowMs}, fetch ${sawFetch}, inflight ${inflight})`,
              ),
            );
            return;
          }
          requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      });
    },
    { ...target, rowSelector },
  );
}

async function markStale(page: Page, channelId: string) {
  await page.evaluate(async (id) => {
    const client = (
      window as unknown as {
        __BUZZ_E2E_QUERY_CLIENT__?: {
          invalidateQueries: (
            filters: unknown,
            options?: unknown,
          ) => Promise<void>;
        };
      }
    ).__BUZZ_E2E_QUERY_CLIENT__;
    if (!client) throw new Error("no e2e query client");
    // Exactly what a 5-minute absence does to the query: stale, data kept.
    await client.invalidateQueries({
      queryKey: ["channel-messages", id],
      exact: true,
      refetchType: "none",
    });
  }, channelId);
}

async function evict(page: Page, channelId: string) {
  await page.evaluate((id) => {
    const client = (
      window as unknown as {
        __BUZZ_E2E_QUERY_CLIENT__?: {
          removeQueries: (filters: unknown) => void;
        };
      }
    ).__BUZZ_E2E_QUERY_CLIENT__;
    if (!client) throw new Error("no e2e query client");
    client.removeQueries({ queryKey: ["channel-messages", id], exact: true });
    client.removeQueries({ queryKey: ["channel-window", id], exact: true });
  }, channelId);
}

/** The real timeline's rows on screen, as the reader sees them. */
async function visibleRowRects(page: Page) {
  return page.evaluate(() => {
    const timeline = document.querySelector('[data-testid="message-timeline"]');
    if (!timeline) return [];
    const bounds = timeline.getBoundingClientRect();
    return Array.from(
      timeline.querySelectorAll<HTMLElement>("[data-message-id]"),
      (row) => {
        const rect = row.getBoundingClientRect();
        return {
          id: row.dataset.messageId ?? "",
          top: rect.top,
          height: rect.height,
          text: row.textContent ?? "",
          visible: rect.bottom > bounds.top && rect.top < bounds.bottom,
        };
      },
    )
      .filter((row) => row.visible && row.height > 0)
      .map(({ visible: _visible, ...row }) => row);
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/** Frames from the switch commit (title shows) to the first cached row. */
function paintAfterSwitch(sample: Sample): number {
  return sample.firstRowMs - sample.titleMs;
}

function report(label: string, samples: Sample[]) {
  const fmt = (values: number[]) =>
    `median ${median(values).toFixed(1)} ms [${values.map((v) => v.toFixed(0)).join(",")}]`;
  /* eslint-disable-next-line no-console */
  console.log(
    `CHSWITCH ${label}: click->title ${fmt(samples.map((s) => s.titleMs))}; title->firstRow ${fmt(samples.map(paintAfterSwitch))}; click->firstRow ${fmt(samples.map((s) => s.firstRowMs))}; click->full ${fmt(samples.map((s) => s.fullMs))}`,
  );
}

const RUNS = 5;

test.describe("channel switch is instant for a cached channel", () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(90_000);
    await installMockBridge(page, { channelHeadDelayMs: RELAY_MS });
    await page.goto("/");
    await page.waitForFunction(
      () => typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function",
    );
    // Visit both channels once so A is cached, and warm the code paths.
    for (const target of [A, B, A, B]) {
      await page.getByTestId(target.testId).click();
      await settle(page, target.title);
    }
  });

  test("re-entering a fresh cached channel paints its rows within budget", async ({
    page,
  }) => {
    const samples: Sample[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      samples.push(await measureSwitch(page, A, A_ROW));
      await settle(page, A.title);
      await page.getByTestId(B.testId).click();
      await settle(page, B.title);
    }
    report("fresh", samples);
    expect(median(samples.map(paintAfterSwitch))).toBeLessThanOrEqual(
      CACHED_FIRST_PAINT_BUDGET_MS,
    );
    // The whole click, capture and copy cost included, beats one relay trip.
    expect(median(samples.map((s) => s.firstRowMs))).toBeLessThan(RELAY_MS);
  });

  test("re-entering a stale cached channel paints its rows before the relay answers", async ({
    page,
  }) => {
    const aId = await channelIdFor(page, A.testId);
    const samples: Sample[] = [];
    for (let run = 0; run < RUNS; run += 1) {
      await markStale(page, aId);
      samples.push(await measureSwitch(page, A, A_ROW));
      await settle(page, A.title);
      await page.getByTestId(B.testId).click();
      await settle(page, B.title);
    }
    report("stale", samples);
    expect(median(samples.map(paintAfterSwitch))).toBeLessThanOrEqual(
      CACHED_FIRST_PAINT_BUDGET_MS,
    );
    expect(median(samples.map((s) => s.firstRowMs))).toBeLessThan(RELAY_MS);
  });

  // 12.4 ships with hover/focus prefetch off (CHANNEL_HOVER_PREFETCH_ENABLED
  // in useChannelPrefetchIntent.ts); 12.5 brings it back. Positive check:
  // resting the pointer on, or keyboard-focusing, a sidebar row whose cache
  // was evicted issues no relay window fetch and no head-cache read, store or
  // touch.
  test("12.4: hovering or focusing a sidebar channel fetches and writes nothing", async ({
    page,
  }) => {
    const INTENT_COMMANDS = [
      "get_channel_window",
      "channel_head_cache_load",
      "channel_head_cache_store",
      "channel_head_cache_clear",
      "offline_cache_list",
      "offline_cache_put",
    ];
    const aId = await channelIdFor(page, A.testId);
    // Commands about A only, so B's own background traffic cannot interfere.
    const intentCommands = () =>
      page.evaluate(
        ({ names, id }) =>
          (window.__BUZZ_E2E_COMMAND_LOG__ ?? [])
            .filter(
              (entry) =>
                names.includes(entry.command) &&
                JSON.stringify(entry.payload ?? null).includes(id),
            )
            .map((entry) => entry.command),
        { names: INTENT_COMMANDS, id: aId },
      );
    // Dwell far beyond the 60 ms intent delay and the relay round-trip.
    const DWELL_MS = RELAY_MS + 600;
    for (let run = 0; run < 3; run += 1) {
      // A cold row: with prefetch on, either intent would fetch it.
      await evict(page, aId);
      await page.mouse.move(0, 0);
      const before = await intentCommands();
      await page.getByTestId(A.testId).hover();
      await page.waitForTimeout(DWELL_MS);
      await page.mouse.move(0, 0);
      await page.getByTestId(A.testId).focus();
      await page.waitForTimeout(DWELL_MS);
      await page.getByTestId(A.testId).blur();
      await page.waitForTimeout(200);
      expect(await intentCommands(), `run ${run}`).toEqual(before);
      await expect(page.getByTestId("chat-title")).toHaveText(B.title);
    }
    // The click is still a visit: it fetches the window.
    const before = (await intentCommands()).length;
    await page.getByTestId(A.testId).click();
    await settle(page, A.title);
    expect(
      (await intentCommands()).slice(before).includes("get_channel_window"),
    ).toBe(true);
  });
  test("the copy shows the rows the reader left, where the real list lands them", async ({
    page,
  }) => {
    // A non-default Font size: the copy must follow the app's root overrides.
    await page.evaluate(() => {
      document.documentElement.dataset.fontSize = "larger";
    });
    await page.getByTestId(A.testId).click();
    await settle(page, A.title);
    const left = await visibleRowRects(page);
    expect(left.length).toBeGreaterThan(0);
    await page.getByTestId(B.testId).click();
    await settle(page, B.title);
    const shown = await page.evaluate(async (testId) => {
      document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.click();
      const overlay = await new Promise<Element | null>((resolve) => {
        const start = performance.now();
        const poll = () => {
          const found = document.querySelector(
            '[data-paint-snapshot="painted"]',
          );
          // Measure on the next frame: the copy's first alignment pass.
          if (found) requestAnimationFrame(() => resolve(found));
          else if (performance.now() - start > 5_000) resolve(null);
          else requestAnimationFrame(poll);
        };
        poll();
      });
      const root = (
        overlay as { __buzzE2EPaintSnapshotRoot?: ShadowRoot } | null
      )?.__buzzE2EPaintSnapshotRoot;
      if (!overlay || !root) return null;
      const bounds = overlay.getBoundingClientRect();
      return Array.from(
        root.querySelectorAll<HTMLElement>("[data-message-id]"),
        (row) => {
          const rect = row.getBoundingClientRect();
          return {
            id: row.dataset.messageId ?? "",
            top: rect.top,
            height: rect.height,
            text: row.textContent ?? "",
            visible: rect.bottom > bounds.top && rect.top < bounds.bottom,
          };
        },
      ).filter((row) => row.visible);
    }, A.testId);
    expect(shown, "re-entry painted a copy").not.toBeNull();
    const copy = new Map((shown ?? []).map((row) => [row.id, row]));
    for (const row of left) {
      const painted = copy.get(row.id);
      expect(painted, `copy shows ${row.id}`).toBeTruthy();
      expect(painted?.text).toBe(row.text);
      expect(Math.abs((painted?.top ?? 0) - row.top)).toBeLessThanOrEqual(1);
      expect(Math.abs((painted?.height ?? 0) - row.height)).toBeLessThanOrEqual(
        1,
      );
    }
    await settle(page, A.title);
    expect(await visibleRowRects(page)).toEqual(left);
  });
  test("hovering the channel being read keeps its scrolled-back history", async ({
    page,
  }) => {
    const aId = await channelIdFor(page, A.testId);
    // A is cached. Its rows can paint before the live subscription starts
    // its mandatory refresh. Let that visit finish before testing hover.
    const headReads = () =>
      page.evaluate(
        (id) =>
          (window.__BUZZ_E2E_COMMAND_LOG__ ?? []).filter(
            ({ command, payload }) => {
              const args = payload as {
                channelId?: string;
                cursor?: unknown;
              } | null;
              return (
                command === "get_channel_window" &&
                args?.channelId === id &&
                args.cursor === null
              );
            },
          ).length,
        aId,
      );
    const visits = await headReads();
    await page.getByTestId(A.testId).click();
    await expect.poll(headReads).toBeGreaterThan(visits);
    await settle(page, A.title);
    const cachedRows = () =>
      page.evaluate((id) => {
        const client = (
          window as unknown as {
            __BUZZ_E2E_QUERY_CLIENT__?: {
              getQueryData: (key: unknown) => unknown[] | undefined;
            };
          }
        ).__BUZZ_E2E_QUERY_CLIENT__;
        return client?.getQueryData(["channel-messages", id])?.length ?? 0;
      }, aId);
    const newestWindow = await cachedRows();
    // Scroll back until an older page has loaded.
    await expect
      .poll(
        async () => {
          await page.evaluate(() => {
            const scroller = document.querySelector<HTMLElement>(
              '[data-testid="message-timeline"]',
            );
            if (scroller) scroller.scrollTop = 0;
          });
          return cachedRows();
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThan(newestWindow);
    // Let the prepend settle, then remember what the reader sees.
    const topRow = () =>
      page.evaluate(async () => {
        const read = () => {
          const scroller = document.querySelector<HTMLElement>(
            '[data-testid="message-timeline"]',
          );
          if (!scroller) return null;
          const bounds = scroller.getBoundingClientRect();
          for (const row of scroller.querySelectorAll<HTMLElement>(
            "[data-message-id]",
          )) {
            const rect = row.getBoundingClientRect();
            if (rect.height > 0 && rect.bottom > bounds.top) {
              return `${row.dataset.messageId}@${Math.round(rect.top)}`;
            }
          }
          return null;
        };
        let last = read();
        for (let stable = 0; stable < 10; ) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          const now = read();
          stable = now === last ? stable + 1 : 0;
          last = now;
        }
        return last;
      });
    const before = await topRow();
    const history = await cachedRows();
    expect(before).not.toBeNull();
    // A quiet channel read for over five minutes: its window is stale.
    await markStale(page, aId);
    // Rest the pointer on this channel's own sidebar row, past the dwell and
    // a full relay round trip.
    // Watch for any newest-window relay read while the pointer rests there.
    await page.evaluate(() => {
      const probe = window as unknown as {
        __CHANNEL_WINDOW_INFLIGHT__?: number;
        __HOVER_FETCH_PEAK__?: number;
        __HOVER_WATCH__?: boolean;
      };
      probe.__HOVER_FETCH_PEAK__ = 0;
      probe.__HOVER_WATCH__ = true;
      const sample = () => {
        probe.__HOVER_FETCH_PEAK__ = Math.max(
          probe.__HOVER_FETCH_PEAK__ ?? 0,
          probe.__CHANNEL_WINDOW_INFLIGHT__ ?? 0,
        );
        if (probe.__HOVER_WATCH__) requestAnimationFrame(sample);
      };
      sample();
    });
    // The pointer is still on the row from the click: leave, then come back.
    await page.mouse.move(0, 0);
    await page.getByTestId(A.testId).hover();
    await page.waitForTimeout(60 + RELAY_MS + 600);
    await page.mouse.move(0, 0);
    const hoverFetches = await page.evaluate(() => {
      const probe = window as unknown as {
        __HOVER_FETCH_PEAK__?: number;
        __HOVER_WATCH__?: boolean;
      };
      probe.__HOVER_WATCH__ = false;
      return probe.__HOVER_FETCH_PEAK__ ?? 0;
    });
    expect(hoverFetches, "hover refetched the channel being read").toBe(0);
    expect(await cachedRows()).toBe(history);
    expect(await topRow()).toBe(before);
  });
});
