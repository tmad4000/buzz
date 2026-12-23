import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

// 12.3 hotfix (Jacob 2026-12-23: "when I'm typing in a reply to the
// bottommost message, it totally jumps off screen", with the text zoomed;
// lane d123r reproduced it on 12.0, 12.1 and 12.2). Buzz's Cmd +/- scales the
// root rem (localStorage "buzz:text-scale"; the webview zoom stays at 1), so
// each zoom is seeded there before load. In every cell of the matrix:
// - at rest at the live end, the reply affordances a reader can reach are
//   reachable: a plain bottommost message's Reply, and the bottom thread's
//   inline "Reply…" composer (bead hk0's guard);
// - while the reader types in the bottom thread's inline reply composer, its
//   caret stays between the header and the composer dock, and the composer
//   stays on screen.

const ROWS = 24;
const MATRIX = [1, 1.2, 1.5].flatMap((z) =>
  [
    [1280, 800],
    [1024, 700],
  ].map(([width, height]) => ({ z, width, height })),
);

async function openSeededChannel(
  page: Page,
  { z, width, height }: { z: number; width: number; height: number },
  { thread = true }: { thread?: boolean } = {},
) {
  await page.setViewportSize({ width, height });
  await page.addInitScript((zoom) => {
    if (zoom === 1) window.localStorage.removeItem("buzz:text-scale");
    else window.localStorage.setItem("buzz:text-scale", String(zoom));
  }, z);
  await installMockBridge(page);
  await page.goto("/");
  await page.waitForFunction(
    () => typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function",
  );
  // Stamped after the mock channel's own fixture rows, so the seeded thread
  // is the bottommost row; it is a question with two short replies (inline).
  const rootId = await page.evaluate(
    ({ rows, bob, alice, charlie, thread }) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing mock emitter");
      const base = Math.floor(Date.now() / 1000) + 60;
      let last = "";
      for (let i = 0; i < rows; i++) {
        last = (0x30 + i).toString(16).padStart(2, "0").repeat(32);
        emit({
          id: last,
          content:
            i === rows - 1
              ? `Caret row ${i}: can someone check the release build?`
              : `Caret row ${i}\n\nSecond paragraph of row ${i}.`,
          pubkey: bob,
          channelName: "general",
          createdAt: base + i * 10,
        });
      }
      if (!thread) return last;
      const after = base + rows * 10;
      emit({
        id: "a1".repeat(32),
        content: "Looks good to me.",
        pubkey: alice,
        channelName: "general",
        parentEventId: last,
        createdAt: after,
      });
      emit({
        id: "a2".repeat(32),
        content: "Same here, one nit inline.",
        pubkey: charlie,
        channelName: "general",
        parentEventId: last,
        createdAt: after + 5,
      });
      return last;
    },
    {
      rows: ROWS,
      thread,
      bob: TEST_IDENTITIES.bob.pubkey,
      alice: TEST_IDENTITIES.alice.pubkey,
      charlie: TEST_IDENTITIES.charlie.pubkey,
    },
  );
  await page.getByTestId("channel-general").click();
  const timeline = page.getByTestId("message-timeline");
  await expect(timeline.getByText(`Caret row ${ROWS - 1}`)).toBeVisible();
  // At rest at the live end.
  await expect
    .poll(() =>
      timeline.evaluate(async (node) => {
        const start = node.scrollTop;
        for (let f = 0; f < 10; f++)
          await new Promise<void>((r) => requestAnimationFrame(() => r()));
        return (
          node.scrollTop === start &&
          node.scrollHeight - node.clientHeight - node.scrollTop <= 32
        );
      }),
    )
    .toBe(true);
  return { rootId, timeline };
}

const hitsItself = (target: Locator) =>
  target
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const hit = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      return !!hit && (hit === el || el.contains(hit));
    })
    .catch(() => false);

/** What a pointer at the target's centre lands on, and the visible band. */
const hitReport = (target: Locator) =>
  target
    .evaluate((el) => {
      const describe = (node: Element | null) => {
        if (!node) return null;
        const own = node.getAttribute("data-testid");
        const near = node.closest("[data-testid]")?.getAttribute("data-testid");
        return `${node.tagName.toLowerCase()}${own ? `[${own}]` : ""}${near && near !== own ? ` in [${near}]` : ""}`;
      };
      const r = el.getBoundingClientRect();
      const scroller = document.querySelector<HTMLElement>(
        '[data-testid="message-timeline"]',
      );
      const dock = document.querySelector(
        '[data-testid="channel-composer-overlay"]',
      );
      const view = scroller?.getBoundingClientRect();
      return {
        target: { top: Math.round(r.top), bottom: Math.round(r.bottom) },
        hit: describe(
          document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2),
        ),
        band: view
          ? {
              top: Math.round(
                view.top +
                  (Number.parseFloat(
                    getComputedStyle(scroller as HTMLElement).paddingTop,
                  ) || 0),
              ),
              bottom: Math.round(
                Math.min(
                  view.bottom,
                  dock?.getBoundingClientRect().top ?? view.bottom,
                ),
              ),
            }
          : null,
      };
    })
    .catch((error) => ({ error: String(error) }));

/** The caret, composer and visible band of the timeline (header to dock). */
const caretGeometry = (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(
      '[data-testid="message-timeline"]',
    );
    const dock = document.querySelector(
      '[data-testid="channel-composer-overlay"]',
    );
    const editor = document.activeElement as HTMLElement | null;
    if (!scroller || !dock || !editor?.isContentEditable) return null;
    const view = scroller.getBoundingClientRect();
    const band = {
      top:
        view.top +
        (Number.parseFloat(getComputedStyle(scroller).paddingTop) || 0),
      bottom: Math.min(view.bottom, dock.getBoundingClientRect().top),
    };
    const selection = document.getSelection();
    let caret: { top: number; bottom: number } | null = null;
    if (selection && selection.rangeCount > 0) {
      const rects = selection.getRangeAt(0).getClientRects();
      const rect = rects[rects.length - 1];
      if (rect && rect.height > 0)
        caret = { top: rect.top, bottom: rect.bottom };
    }
    if (!caret) {
      const box = editor.getBoundingClientRect();
      caret = { top: box.bottom - 20, bottom: box.bottom };
    }
    const composer = editor.closest('[data-testid="message-composer"]');
    const form = composer?.getBoundingClientRect();
    const send = composer
      ?.querySelector('[data-testid="send-message"]')
      ?.getBoundingClientRect();
    return {
      band,
      caret,
      form: form ? { top: form.top, bottom: form.bottom } : null,
      send:
        send && send.height > 0 ? { top: send.top, bottom: send.bottom } : null,
      inline: editor.closest('[data-testid="inline-thread"]') !== null,
    };
  });

for (const cell of MATRIX) {
  const name = `rem z=${cell.z} ${cell.width}x${cell.height}`;

  // Guards (bead hk0), on what a reader can reach at the live end at rest:
  // a plain bottommost message's Reply (hovered on its visible part), and a
  // bottom thread's inline "Reply…" composer. A thread root taller than the
  // band has its own action rail scrolled under the header there; replying
  // to that thread is the inline composer (lane d123h guard, run 1).
  test(`the bottommost plain message's Reply is reachable at rest (${name})`, async ({
    page,
  }) => {
    const { rootId, timeline } = await openSeededChannel(page, cell, {
      thread: false,
    });
    const row = timeline.locator(`[data-message-id="${rootId}"]`).first();
    const box = await row.boundingBox();
    const band = await timeline.evaluate((node) => {
      const view = node.getBoundingClientRect();
      const dock = document
        .querySelector('[data-testid="channel-composer-overlay"]')
        ?.getBoundingClientRect();
      return {
        top:
          view.top +
          (Number.parseFloat(getComputedStyle(node).paddingTop) || 0),
        bottom: Math.min(view.bottom, dock?.top ?? view.bottom),
      };
    });
    if (!box) throw new Error("Missing bottom row");
    // A pointer, not Playwright's actionability scroll: onto the row's part
    // inside the visible band.
    const y = Math.min(Math.max(box.y, band.top) + 6, band.bottom - 6);
    await page.mouse.move(box.x + box.width / 2, y);
    const reply = page.getByTestId(`reply-message-${rootId}`).first();
    await expect(reply).toBeVisible();
    let reachable = false;
    for (let attempt = 0; attempt < 10 && !reachable; attempt++) {
      reachable = await hitsItself(reply);
      if (!reachable) await page.waitForTimeout(100);
    }
    expect(
      reachable,
      `Reply reachable: ${JSON.stringify(await hitReport(reply))}`,
    ).toBe(true);
  });

  test(`the bottom thread's inline Reply composer is reachable at rest (${name})`, async ({
    page,
  }) => {
    const { rootId } = await openSeededChannel(page, cell);
    const inline = page.locator(
      `[data-testid="inline-thread"][data-thread-head-id="${rootId}"]`,
    );
    await expect(inline).toHaveCount(1);
    const editor = inline.getByTestId("message-input").first();
    let reachable = false;
    for (let attempt = 0; attempt < 10 && !reachable; attempt++) {
      reachable = await hitsItself(editor);
      if (!reachable) await page.waitForTimeout(100);
    }
    expect(
      reachable,
      `inline Reply composer reachable: ${JSON.stringify(await hitReport(editor))}`,
    ).toBe(true);
  });

  test(`typing in the bottom thread's inline reply keeps the caret on screen (${name})`, async ({
    page,
  }) => {
    const { rootId, timeline } = await openSeededChannel(page, cell);
    const inline = page.locator(
      `[data-testid="inline-thread"][data-thread-head-id="${rootId}"]`,
    );
    await expect(inline).toHaveCount(1);
    const editor = inline.getByTestId("message-input").first();
    // Reach it the way a reader does: real wheel input until it is clickable.
    const view = await timeline.boundingBox();
    if (!view) throw new Error("Missing timeline");
    for (let step = 0; step < 40 && !(await hitsItself(editor)); step++) {
      await page.mouse.move(view.x + view.width / 2, view.y + view.height / 3);
      await page.mouse.wheel(0, -60);
      await page.waitForTimeout(150);
    }
    await editor.click();
    await expect(editor).toBeFocused();
    const lines = [
      ...Array.from(
        { length: 8 },
        (_, i) => `Reply line ${i + 1} to the bottom thread`,
      ),
      `${Array.from({ length: 40 }, (_, i) => `long${i}`).join(" ")} wraps across the composer`,
    ];
    let sendChecked = 0;
    for (const [index, line] of lines.entries()) {
      if (index > 0) await page.keyboard.press("Shift+Enter");
      await page.keyboard.type(line);
      await page.waitForTimeout(300);
      const geometry = await caretGeometry(page);
      expect(geometry, "the inline reply editor keeps focus").not.toBeNull();
      if (!geometry) return;
      const detail = JSON.stringify({ line: index + 1, ...geometry });
      expect(geometry.inline, detail).toBe(true);
      expect(
        geometry.caret.bottom,
        `caret above the dock: ${detail}`,
      ).toBeLessThanOrEqual(geometry.band.bottom + 1);
      expect(
        geometry.caret.top,
        `caret below the header: ${detail}`,
      ).toBeGreaterThanOrEqual(geometry.band.top - 1);
      expect(
        geometry.form && geometry.form.top < geometry.band.bottom,
        `composer on screen: ${detail}`,
      ).toBe(true);
      // Send stays above the dock with the caret, whenever both fit in the
      // band (the caret wins when they cannot).
      if (
        geometry.send &&
        geometry.send.bottom - geometry.caret.top <=
          geometry.band.bottom - geometry.band.top - 16
      ) {
        sendChecked++;
        expect(
          geometry.send.bottom,
          `Send above the dock: ${detail}`,
        ).toBeLessThanOrEqual(geometry.band.bottom + 1);
      }
    }
    // The Send check must not silently skip: at z=1 caret and Send always
    // fit in the band, so it has to have run (review r2 (b)).
    if (cell.z === 1)
      expect(sendChecked, "Send above the dock was checked").toBeGreaterThan(0);
  });
}
