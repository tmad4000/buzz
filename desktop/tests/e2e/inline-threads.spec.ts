import { waitForMockChannelHeadReady } from "../helpers/channelHeadReady";
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import { installMockBridge, TEST_IDENTITIES } from "../helpers/bridge";

const shots =
  process.env.BUZZ_INLINE_SCREENSHOTS ?? "test-results/inline-threads";
// Root ruling 12.0 (bead buzz-lanes-ec2 vs this test's anchor invariant):
// (a) a reply composer that already clears the dock moves NOTHING (the
// original exact positions); (b) one under the dock is revealed by at most
// ONE scroll command, after which the held card, the replied-to target and
// Send are fully between header and dock and stay put for STABLE_FRAMES rAF
// frames; (c) either way Send's centre hit-tests to Send. Each geometry pins
// its branch, so both run.
const STABLE_FRAMES = 10;
for (const geometry of ["composer under dock", "composer clears dock"] as const)
  test(`held durable inline publish preserves queue height, anchor and real nested Reply hit testing (${geometry})`, async ({
    page,
  }, info) => {
    // "clears dock" needs room for the whole thread block (target, held card,
    // grown composer) between header and dock: at 720 px that band is only
    // ~384 px (lane d120-eg-is: header 163, dock 547), so lifting the thread
    // pushed the target under the header and ec2 rightly revealed it.
    if (geometry === "composer clears dock")
      await page.setViewportSize({ width: 1280, height: 1000 });
    await installMockBridge(page);
    await page.goto("/");
    await page.getByTestId("channel-general").click();
    await waitForMockChannelHeadReady(
      page,
      "general",
      "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
    );
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByTestId("settings-nav-appearance").click();
    await page.getByTestId("thread-display-channels-collapsed").click();
    await page.getByTestId("thread-display-replies-expanded").click();
    await page.getByTestId("settings-back-to-app").click();
    await page.getByTestId("channel-random").click();
    await page.getByTestId("channel-general").click();
    await waitForMockChannelHeadReady(
      page,
      "general",
      "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
    );
    const root = "f1".repeat(32),
      child = "f2".repeat(32),
      other = "f3".repeat(32);
    await page.evaluate(
      ({ root, child, other, pubkey, clearsDock }) => {
        const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
        if (!emit) throw new Error("Missing mock emitter");
        const createdAt = Math.floor(Date.now() / 1000) + 30;
        const messages: [string, string, string?][] = [
          [root, "Held inline root", undefined],
          [child, "Held inline nested target", root],
          ["f4".repeat(32), "Existing nested reply", child],
          [other, "Independent panel root", undefined],
          ["f5".repeat(32), "Independent panel reply", other],
        ];
        // Later roots below the thread lift the bottom-pinned inline composer
        // well clear of the dock: the "nothing moves" branch.
        if (clearsDock)
          for (let n = 0; n < 2; n++)
            messages.push([`e${n}`.repeat(32), `Filler root ${n}`, undefined]);
        messages.forEach(([id, content, parentEventId], index) => {
          emit({
            id,
            content,
            parentEventId,
            pubkey,
            channelName: "general",
            createdAt: createdAt + index,
          });
        });
      },
      {
        root,
        child,
        other,
        pubkey: TEST_IDENTITIES.bob.pubkey,
        clearsDock: geometry === "composer clears dock",
      },
    );
    const inline = page.locator(
      `[data-testid="inline-thread"][data-thread-head-id="${root}"]`,
    );
    await page
      .locator(
        `[data-testid="message-thread-summary"][data-thread-head-id="${root}"]`,
      )
      .click();
    await expect(inline).toContainText("Existing nested reply");
    await page
      .locator(
        `[data-testid="open-thread-side-panel"][data-thread-head-id="${other}"]`,
      )
      .click();
    const editor = inline.getByTestId("message-input");
    await editor.fill("Held pending inline reply");
    await page.evaluate(() => window.__BUZZ_E2E_HOLD_OUTBOX_PUBLISH__?.(true));
    try {
      await inline.getByTestId("send-message").click();
      await expect
        .poll(() =>
          page.evaluate(() => window.__BUZZ_E2E_HELD_OUTBOX_PUBLISHES__?.()),
        )
        .toBe(1);
      await expect(editor).toBeEmpty();
      const queued = inline
        .getByRole("article", { name: "Queued message" })
        .filter({
          has: page.getByText("Held pending inline reply", { exact: true }),
        });
      await expect(queued).toHaveCount(1);
      await expect(queued).toBeVisible();
      const queueId = await queued.getAttribute("data-outbox-id");
      if (!queueId) throw new Error("Missing durable queue identity");
      // Park BEFORE any position is captured: the held card, target, composer
      // and scroll baselines must all describe the parked geometry (lane
      // d120-geom17: parking after cardBefore made it stale by the parking
      // distance, 32-176 px).
      if (geometry === "composer under dock") {
        // Deterministic branch (b): park the compact composer's bottom just
        // above the dock, so Reply's growth (banner and expanded toolbar)
        // must overlap it. Lane d120-n2-is: left where earlier steps put it,
        // it sat 118 px clear (composer 391-429, dock 547), the grown composer
        // still fit, and nothing needed revealing. A reader's wheel scroll,
        // which g1d honours.
        const timelineBox = await page
          .getByTestId("message-timeline")
          .boundingBox();
        if (!timelineBox) throw new Error("Missing timeline box");
        await page.mouse.move(
          timelineBox.x + timelineBox.width / 2,
          timelineBox.y + timelineBox.height / 2,
        );
        const dockGap = () =>
          page.evaluate((root) => {
            const form = document.querySelector(
              `[data-testid="inline-thread"][data-thread-head-id="${root}"] [data-testid="message-composer"]`,
            );
            const overlay = document.querySelector(
              '[data-testid="channel-composer-overlay"]',
            );
            if (!form || !overlay) return Number.NaN;
            return (
              overlay.getBoundingClientRect().top -
              form.getBoundingClientRect().bottom
            );
          }, root);
        await expect
          .poll(
            async () => {
              const gap = await dockGap();
              // Wheel up moves the content (and the composer) down.
              if (gap > 24) await page.mouse.wheel(0, -Math.min(gap - 12, 120));
              else if (gap < 4) await page.mouse.wheel(0, 12 - gap);
              await page.waitForTimeout(120);
              const settled = await dockGap();
              return settled >= 4 && settled <= 24;
            },
            { timeout: 10_000 },
          )
          .toBe(true);
      }
      const cardBefore = await queued.boundingBox();
      if (!cardBefore) throw new Error("Missing visible pending card box");
      const statusBefore = await queued.getByRole("status").innerText();
      const progressBefore = await queued
        .getByRole("progressbar")
        .evaluateAll((elements) =>
          elements.map((element) => element.getAttribute("aria-valuenow")),
        );
      const target = inline.locator(`[data-message-id="${child}"]`);
      const composer = inline.getByTestId("message-composer");
      await expect(composer).toHaveJSProperty("tagName", "FORM");
      const composerFooter = composer.locator("xpath=ancestor::footer[1]");
      await expect(composerFooter).toHaveCount(1);
      await expect(composer).toHaveAttribute("data-compact", "true");
      const nestedToggle = inline.locator(
        `[data-testid="inline-branch-toggle"][data-thread-head-id="${child}"]`,
      );
      await expect(nestedToggle).toHaveAttribute("aria-expanded", "true");
      await expect(
        inline.getByText("Existing nested reply", { exact: true }),
      ).toBeVisible();
      const rowIdsBefore = await inline
        .locator('[data-testid="message-row"][data-message-id]')
        .evaluateAll((rows) =>
          rows.map((row) => row.getAttribute("data-message-id")),
        );
      await target.hover();
      const before = await target.boundingBox();
      if (!before) throw new Error("Missing visible nested Reply target");
      const beforeInline = await inline.boundingBox();
      if (!beforeInline) throw new Error("Missing inline layout box");
      const height = beforeInline.height;
      const composerBefore = await composer.boundingBox();
      const footerBefore = await composerFooter.boundingBox();
      if (!composerBefore || !footerBefore)
        throw new Error("Missing compact composer form or owning footer box");
      const timeline = page.getByTestId("message-timeline");
      const estimates = Number(
        await timeline.getAttribute("data-virtua-estimate-call-count"),
      );
      const scroll = await timeline.evaluate((element) => element.scrollTop);
      // From the Reply click on: every timeline scroll position (trace) and
      // every scroll COMMAND that moves the timeline (writes): scrollTop
      // writes that change it, and scrollIntoView/scrollTo/scrollBy on the
      // timeline or anything inside it. "At most one reveal" counts writes.
      await timeline.evaluate((element) => {
        const trace = [element.scrollTop];
        const writes: string[] = [];
        const record = window as unknown as {
          __REPLY_SCROLL_TRACE__: number[];
          __REPLY_SCROLL_WRITES__: string[];
          __REPLY_SCROLL_RESTORE__: () => void;
        };
        record.__REPLY_SCROLL_TRACE__ = trace;
        record.__REPLY_SCROLL_WRITES__ = writes;
        const onScroll = () => trace.push(element.scrollTop);
        element.addEventListener("scroll", onScroll, { passive: true });
        // Undo every patch below (review nit): the recorder must not outlive
        // its measurement window.
        const originals = (
          ["scrollIntoView", "scrollTo", "scrollBy"] as const
        ).map((name) => [name, Element.prototype[name]] as const);
        record.__REPLY_SCROLL_RESTORE__ = () => {
          element.removeEventListener("scroll", onScroll);
          // The own scrollTop accessor shadows the prototype's; dropping it
          // restores the native setter.
          delete (element as unknown as { scrollTop?: number }).scrollTop;
          for (const [name, original] of originals)
            Object.defineProperty(Element.prototype, name, {
              configurable: true,
              writable: true,
              value: original,
            });
          record.__REPLY_SCROLL_RESTORE__ = () => {};
        };
        const scrollTop = Object.getOwnPropertyDescriptor(
          Element.prototype,
          "scrollTop",
        );
        if (scrollTop?.set && scrollTop.get) {
          const { get, set } = scrollTop;
          Object.defineProperty(element, "scrollTop", {
            configurable: true,
            get() {
              return get.call(this);
            },
            set(value: number) {
              const before = get.call(this);
              set.call(this, value);
              if (Math.abs(get.call(this) - before) > 0.5)
                writes.push(
                  `scrollTop ${Math.round(before)}->${Math.round(value)}`,
                );
            },
          });
        }
        for (const name of [
          "scrollIntoView",
          "scrollTo",
          "scrollBy",
        ] as const) {
          const original = Element.prototype[name] as (
            ...args: unknown[]
          ) => void;
          Object.defineProperty(Element.prototype, name, {
            configurable: true,
            writable: true,
            value(this: Element, ...args: unknown[]) {
              if (element === this || element.contains(this))
                writes.push(
                  `${name} ${this.getAttribute("data-testid") ?? this.tagName}`,
                );
              return original.apply(this, args);
            },
          });
        }
      });
      const chromeBefore = await page.evaluate(() => {
        const scroller = document.querySelector<HTMLElement>(
          '[data-testid="message-timeline"]',
        );
        const overlay = document.querySelector(
          '[data-testid="channel-composer-overlay"]',
        );
        return {
          header: scroller
            ? Math.round(
                scroller.getBoundingClientRect().top +
                  Number.parseFloat(getComputedStyle(scroller).paddingTop),
              )
            : null,
          dock: overlay
            ? Math.round(overlay.getBoundingClientRect().top)
            : null,
        };
      });
      const replyClickedAt = Date.now();
      // A real pointer click must succeed while delivery and the queue row are held.
      await inline
        .getByTestId(`reply-message-${child}`)
        .click({ timeout: 5000 });
      await expect(composer).toHaveAttribute("data-compact", "false");
      await expect(inline.getByTestId("reply-target")).toContainText(
        "Held inline nested target",
      );
      await expect(nestedToggle).toHaveAttribute("aria-expanded", "true");
      await expect(
        inline.getByText("Existing nested reply", { exact: true }),
      ).toBeVisible();
      await expect(queued).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => window.__BUZZ_E2E_HELD_OUTBOX_PUBLISHES__?.()),
        )
        .toBe(1);
      // Let a reveal finish, including ec2's settle check (700 ms), before
      // sampling: at least 1 s after the click and steady for 250 ms.
      await expect
        .poll(
          () =>
            timeline.evaluate(async (element, waited) => {
              const first = element.scrollTop;
              await new Promise((resolve) => setTimeout(resolve, 250));
              return waited >= 1000 && Math.abs(element.scrollTop - first) <= 1;
            }, Date.now() - replyClickedAt),
          { timeout: 4000 },
        )
        .toBe(true);
      const samples = await target.evaluate(
        async (element, { queueId, frames }) => {
          const scroller = element.closest('[data-testid="message-timeline"]');
          if (!(scroller instanceof HTMLElement))
            throw new Error("Missing timeline owner");
          const rows = [];
          for (let frame = 0; frame < frames; frame++) {
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
            const card = document.querySelector(
              `[data-outbox-id="${queueId}"]`,
            );
            if (!(card instanceof HTMLElement))
              throw new Error("Held pending card disappeared");
            rows.push({
              cardHeight: card.getBoundingClientRect().height,
              cardTop: card.getBoundingClientRect().top,
              status: card
                .querySelector('[role="status"]')
                ?.textContent?.trim(),
              progress: [...card.querySelectorAll('[role="progressbar"]')].map(
                (progress) => progress.getAttribute("aria-valuenow"),
              ),
              top: element.getBoundingClientRect().top,
              scrollTop: scroller.scrollTop,
              estimateCalls: Number(scroller.dataset.virtuaEstimateCallCount),
            });
          }
          return rows;
        },
        { queueId, frames: STABLE_FRAMES },
      );
      const afterInline = await inline.boundingBox();
      const composerAfter = await composer.boundingBox();
      const footerAfter = await composerFooter.boundingBox();
      if (!afterInline || !composerAfter || !footerAfter)
        throw new Error(
          "Inline, composer form or owning footer disappeared during click",
        );
      const inlineDelta = afterInline.height - height;
      const composerDelta = composerAfter.height - composerBefore.height;
      const footerDelta = footerAfter.height - footerBefore.height;
      const rowIdsAfter = await inline
        .locator('[data-testid="message-row"][data-message-id]')
        .evaluateAll((rows) =>
          rows.map((row) => row.getAttribute("data-message-id")),
        );
      await info.attach("held-inline-layout-samples", {
        body: JSON.stringify({
          before,
          height,
          estimates,
          scroll,
          queueId,
          cardBefore,
          statusBefore,
          progressBefore,
          composerBefore,
          composerAfter,
          footerBefore,
          footerAfter,
          inlineDelta,
          composerDelta,
          footerDelta,
          rowIdsBefore,
          rowIdsAfter,
          samples,
        }),
        contentType: "application/json",
      });
      // Both branches: after the Reply (and any reveal) nothing moves for
      // STABLE_FRAMES frames.
      expect(samples).toHaveLength(STABLE_FRAMES);
      expect(
        Math.max(...samples.map((row) => row.top)) -
          Math.min(...samples.map((row) => row.top)),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.max(...samples.map((row) => row.scrollTop)) -
          Math.min(...samples.map((row) => row.scrollTop)),
      ).toBeLessThanOrEqual(1);
      expect(samples.at(-1)?.estimateCalls).toBe(samples[0].estimateCalls);
      // Which branch ran: each geometry pins it, so both are exercised.
      const revealDelta = samples[samples.length - 1].scrollTop - scroll;
      const revealed = Math.abs(revealDelta) > 1;
      const { trace, writes } = await page.evaluate(() => {
        (
          window as unknown as { __REPLY_SCROLL_RESTORE__?: () => void }
        ).__REPLY_SCROLL_RESTORE__?.();
        const record = window as unknown as {
          __REPLY_SCROLL_TRACE__: number[];
          __REPLY_SCROLL_WRITES__: string[];
        };
        return {
          trace: record.__REPLY_SCROLL_TRACE__,
          writes: record.__REPLY_SCROLL_WRITES__,
        };
      });
      expect(
        revealed,
        `${geometry} takes the ${revealed ? "reveal" : "still"} branch: ${JSON.stringify(
          {
            revealDelta,
            writes,
            before: {
              ...chromeBefore,
              composer: composerBefore,
              target: before,
              card: cardBefore,
            },
          },
        )}`,
      ).toBe(geometry === "composer under dock");
      const steps = trace
        .slice(1)
        .map((value, index) => value - trace[index])
        .filter((step) => Math.abs(step) > 0.5);
      if (!revealed) {
        // (a) The composer already cleared the dock: no scroll at all.
        expect(writes).toEqual([]);
        expect(steps).toEqual([]);
      } else {
        // (b) At most ONE reveal: one scroll command moved the timeline, and
        // every scroll step it produced (a smooth reveal fires many) goes one
        // way, never back and forth.
        expect(writes.length, `scroll writes ${JSON.stringify(writes)}`).toBe(
          1,
        );
        expect(
          steps.every((step) => Math.sign(step) === Math.sign(revealDelta)),
          `one-way reveal, steps ${JSON.stringify(steps)}`,
        ).toBe(true);
      }
      for (const sample of samples) {
        expect(
          Math.abs(sample.cardHeight - cardBefore.height),
        ).toBeLessThanOrEqual(1);
        if (!revealed)
          // (a) the original invariant: the held card does not move.
          expect(Math.abs(sample.cardTop - cardBefore.y)).toBeLessThanOrEqual(
            1,
          );
        // (b) it moved only by the reveal's scroll: no relayout.
        else
          expect(
            Math.abs(sample.cardTop - (cardBefore.y - revealDelta)),
          ).toBeLessThanOrEqual(1);
        expect(sample.status).toBe(statusBefore.trim());
        expect(sample.progress).toEqual(progressBefore);
      }
      // The banner is a sibling before the form, inside this same owning footer.
      // Only that footer may grow; the existing nested branch stays unchanged.
      expect(rowIdsAfter).toEqual(rowIdsBefore);
      expect(composerDelta).toBeGreaterThan(0);
      expect(footerDelta).toBeGreaterThan(0);
      expect(Math.abs(inlineDelta - footerDelta)).toBeLessThanOrEqual(2);
      if (!revealed) {
        // (a) the original invariant: target and scroll exactly where they were.
        expect(
          Math.abs(samples[samples.length - 1].top - before.y),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(samples[samples.length - 1].scrollTop - scroll),
        ).toBeLessThanOrEqual(1);
      } else {
        // (b) the target moved only by the reveal's scroll.
        expect(
          Math.abs(samples[samples.length - 1].top - (before.y - revealDelta)),
        ).toBeLessThanOrEqual(1);
      }
      // (a) and (b): the held card and the replied-to target are fully visible
      // between the header and the dock, and (c) Send's centre hit-tests to
      // Send itself.
      const placement = await page.evaluate(
        ({ queueId, child, root }) => {
          const scroller = document.querySelector<HTMLElement>(
            '[data-testid="message-timeline"]',
          );
          const overlay = document.querySelector<HTMLElement>(
            '[data-testid="channel-composer-overlay"]',
          );
          const thread = document.querySelector(
            `[data-testid="inline-thread"][data-thread-head-id="${root}"]`,
          );
          const card = document.querySelector(`[data-outbox-id="${queueId}"]`);
          const row = thread?.querySelector(`[data-message-id="${child}"]`);
          const send = thread?.querySelector('[data-testid="send-message"]');
          if (!scroller || !overlay || !card || !row || !send) return "missing";
          const header =
            scroller.getBoundingClientRect().top +
            Number.parseFloat(getComputedStyle(scroller).paddingTop);
          const dock = overlay.getBoundingClientRect().top;
          const problems = [];
          for (const [name, element] of [
            ["card", card],
            ["target", row],
            ["send", send],
          ] as const) {
            const rect = element.getBoundingClientRect();
            if (rect.top < header - 0.5 || rect.bottom > dock + 0.5)
              problems.push(
                `${name} ${Math.round(rect.top)}-${Math.round(rect.bottom)}`,
              );
          }
          const rect = send.getBoundingClientRect();
          // An empty composer's Send is disabled and pointer-events: none, so
          // a hit test would fall through to its wrapper. Lift that for the
          // probe only: what it then hits is whatever really covers Send.
          const pointerEvents = (send as HTMLElement).style.pointerEvents;
          (send as HTMLElement).style.pointerEvents = "auto";
          const hit = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
          (send as HTMLElement).style.pointerEvents = pointerEvents;
          if (!hit || !send.contains(hit))
            problems.push(
              `send ${Math.round(rect.top)}-${Math.round(rect.bottom)} hits ${hit?.getAttribute("data-testid") ?? hit?.tagName}`,
            );
          return problems.length
            ? `${problems.join(", ")} (header=${Math.round(header)} dock=${Math.round(dock)})`
            : "visible";
        },
        { queueId, child, root },
      );
      expect(placement).toBe("visible");
      expect(
        await page.evaluate(() =>
          window.__BUZZ_E2E_HOLD_OUTBOX_PUBLISH__?.(false),
        ),
      ).toBe(1);
      const pendingBody = inline
        .getByTestId("message-body")
        .filter({ hasText: /^Held pending inline reply$/ });
      await expect(pendingBody).toBeVisible();
      await expect(queued).toHaveCount(0);
      await editor.fill("Nested send after held publish");
      await inline.getByTestId("send-message").click();
      await expect
        .poll(() =>
          page.evaluate(() =>
            (window.__BUZZ_E2E_COMMAND_PAYLOADS__ ?? [])
              .filter((call) => call.command === "publish_queued_message")
              .map(
                (call) =>
                  (call.payload as { event: { tags: string[][] } }).event.tags,
              ),
          ),
        )
        .toContainEqual(
          expect.arrayContaining([
            ["e", root, "", "root"],
            ["e", child, "", "reply"],
          ]),
        );
      await expect(page.getByTestId("message-thread-panel")).toContainText(
        "Independent panel root",
      );
    } finally {
      await page.evaluate(() => {
        (
          window as unknown as { __REPLY_SCROLL_RESTORE__?: () => void }
        ).__REPLY_SCROLL_RESTORE__?.();
        return window.__BUZZ_E2E_HOLD_OUTBOX_PUBLISH__?.(false);
      });
    }
  });

test("incoming replies above and below a scrolled reader preserve anchor, focused draft and exact caret", async ({
  page,
}, info) => {
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await waitForMockChannelHeadReady(
    page,
    "general",
    "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
  );
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByTestId("settings-nav-appearance").click();
  await page.getByTestId("thread-display-channels-smart").click();
  await page.getByTestId("thread-display-replies-expanded").click();
  await page.getByTestId("settings-back-to-app").click();
  await page.getByTestId("channel-random").click();
  await page.getByTestId("channel-general").click();
  await waitForMockChannelHeadReady(
    page,
    "general",
    "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
  );
  await page
    .getByRole("combobox", { name: "Order", exact: true })
    .selectOption("threads");
  await expect(
    page.getByRole("combobox", { name: "Order", exact: true }),
  ).toHaveValue("threads");
  const ids = {
    closed: "e1".repeat(32),
    above: "e2".repeat(32),
    anchor: "e3".repeat(32),
    below: "e4".repeat(32),
  };
  await page.evaluate(
    ({ ids, pubkey }) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing mock emitter");
      const createdAt = Math.floor(Date.now() / 1000) + 30;
      emit({
        id: ids.closed,
        content: "Quiet thread above reader",
        pubkey,
        createdAt,
        channelName: "general",
      });
      emit({
        id: ids.above,
        content: "Expanded above reader",
        pubkey,
        createdAt: createdAt + 1,
        channelName: "general",
      });
      emit({
        id: "e5".repeat(32),
        parentEventId: ids.above,
        content: "Existing above reply",
        pubkey,
        createdAt: createdAt + 2,
        channelName: "general",
      });
      // Leave a full reading gap above the app-centered navigation target.
      for (let index = 0; index < 10; index++) {
        emit({
          id: (8800 + index).toString(16).padStart(64, "0"),
          content: `Earlier spacer row ${index}`,
          pubkey,
          createdAt: createdAt + 3 + index,
          channelName: "general",
        });
      }
      emit({
        id: ids.anchor,
        content: "Reader anchor message",
        pubkey,
        createdAt: createdAt + 13,
        channelName: "general",
      });
      for (let index = 0; index < 18; index++)
        emit({
          id: (9000 + index).toString(16).padStart(64, "0"),
          content: `Middle reading row ${index}`,
          pubkey,
          createdAt: createdAt + 14 + index,
          channelName: "general",
        });
      emit({
        id: ids.below,
        content: "Expanded below reader",
        pubkey,
        createdAt: createdAt + 32,
        channelName: "general",
      });
      emit({
        id: "e6".repeat(32),
        parentEventId: ids.below,
        content: "Existing below reply",
        pubkey,
        createdAt: createdAt + 33,
        channelName: "general",
      });
      for (let index = 0; index < 17; index++)
        emit({
          id: (10000 + index).toString(16).padStart(64, "0"),
          content: `Later reading row ${index}`,
          pubkey,
          createdAt: createdAt + 34 + index,
          channelName: "general",
        });
    },
    { ids, pubkey: TEST_IDENTITIES.bob.pubkey },
  );
  const timeline = page.getByTestId("message-timeline");
  const anchor = timeline.locator(
    `[data-testid="message-row"][data-message-id="${ids.anchor}"]`,
  );
  const aboveInline = timeline.locator(
    `[data-testid="inline-thread"][data-thread-head-id="${ids.above}"]`,
  );
  const belowInline = timeline.locator(
    `[data-testid="inline-thread"][data-thread-head-id="${ids.below}"]`,
  );
  // Wait for the whole seeded snapshot and both inline query bodies, not just
  // the early anchor row while the deferred list is still chasing its floor.
  const lastSeedId = (10000 + 16).toString(16).padStart(64, "0");
  await expect(
    timeline.locator(`[data-message-id="${lastSeedId}"]`),
  ).toHaveCount(1);
  await expect(anchor).toHaveCount(1);
  await expect(aboveInline).toContainText("Existing above reply");
  await expect(belowInline).toContainText("Existing below reply");
  const expectedOrder = [ids.closed, ids.above, ids.anchor, ids.below];
  const captureFixtureOrder = () =>
    timeline.evaluate((container, fixtureIds) => {
      const rows = [
        ...container.querySelectorAll<HTMLElement>(
          '[data-testid="message-row"][data-message-id]',
        ),
      ];
      const selected = rows.filter((row) =>
        fixtureIds.includes(row.dataset.messageId ?? ""),
      );
      return {
        order: selected.map((row) => row.dataset.messageId),
        positions: selected.map((row) => ({
          id: row.dataset.messageId,
          top: row.getBoundingClientRect().top,
          bottom: row.getBoundingClientRect().bottom,
        })),
        scrollTop: container.scrollTop,
        scrollHeight: container.scrollHeight,
        clientHeight: container.clientHeight,
      };
    }, expectedOrder);
  const orderBeforePosition = await captureFixtureOrder();
  await info.attach("incoming-fixture-order-before-position", {
    body: JSON.stringify(orderBeforePosition),
    contentType: "application/json",
  });
  expect(orderBeforePosition.order).toEqual(expectedOrder);
  type SetupSample = {
    frame: number;
    top: number;
    scrollTop: number;
    scrollHeight: number;
    clientHeight: number;
    estimateCalls: number;
  };
  const setupSamples: {
    phase: string;
    stable: boolean;
    reason: string;
    samples: SetupSample[];
  }[] = [];
  const waitForStableLayout = async (phase: string) => {
    const result = await timeline.evaluate(async (container, anchorId) => {
      const samples: SetupSample[] = [];
      const deadline = performance.now() + 5000;
      // A finite frame and wall-clock bound prevents setup from hiding churn.
      for (let frame = 0; frame < 48; frame++) {
        const arrived = await new Promise<boolean>((resolve) => {
          let handle = 0;
          const timer = window.setTimeout(
            () => {
              cancelAnimationFrame(handle);
              resolve(false);
            },
            Math.max(1, deadline - performance.now()),
          );
          handle = requestAnimationFrame(() => {
            window.clearTimeout(timer);
            resolve(true);
          });
        });
        if (!arrived)
          return { stable: false, reason: "RAF wall cap reached", samples };
        const row = container.querySelector<HTMLElement>(
          `[data-testid="message-row"][data-message-id="${anchorId}"]`,
        );
        if (!row)
          return {
            stable: false,
            reason: "anchor left mounted window",
            samples,
          };
        const estimateCalls = Number(container.dataset.virtuaEstimateCallCount);
        if (!Number.isFinite(estimateCalls))
          return {
            stable: false,
            reason: "missing Virtua estimate counter",
            samples,
          };
        samples.push({
          frame,
          top: row.getBoundingClientRect().top,
          scrollTop: container.scrollTop,
          scrollHeight: container.scrollHeight,
          clientHeight: container.clientHeight,
          estimateCalls,
        });
        const recent = samples.slice(-4);
        if (
          recent.length === 4 &&
          (["top", "scrollTop", "scrollHeight", "clientHeight"] as const).every(
            (key) =>
              Math.max(...recent.map((sample) => sample[key])) -
                Math.min(...recent.map((sample) => sample[key])) <=
              1,
          ) &&
          recent.every(
            (sample) => sample.estimateCalls === recent[0].estimateCalls,
          )
        ) {
          return {
            stable: true,
            reason: "four consecutive stable RAF samples",
            samples,
          };
        }
      }
      return {
        stable: false,
        reason: "did not settle within 48 RAF samples",
        samples,
      };
    }, ids.anchor);
    setupSamples.push({ phase, ...result });
    await info.attach(`incoming-setup-${phase}`, {
      body: JSON.stringify(result),
      contentType: "application/json",
    });
    expect(result.stable, `Reader fixture ${phase}: ${result.reason}`).toBe(
      true,
    );
    return result;
  };
  await waitForStableLayout("seeded");
  // Use the existing real search-result action so navigation preserves this
  // live view and realizes/centers the row through the shared message jump.
  // No direct scroll writes, route mutation, or private hook reset.
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("search-dialog-input").fill("Reader anchor message");
  const anchorSearchResult = page
    .getByTestId("search-results")
    .getByRole("option")
    .filter({ hasText: "Reader anchor message" });
  await expect(anchorSearchResult).toHaveCount(1);
  await expect(anchorSearchResult).toBeVisible();
  await anchorSearchResult.click();
  await expect(page.getByTestId("search-dialog-input")).toBeHidden();
  const captureJumpPlacement = () =>
    anchor.evaluate((element) => {
      const scroller = element.closest('[data-testid="message-timeline"]');
      if (!(scroller instanceof HTMLElement))
        throw new Error("Missing scroll owner");
      const row = element.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      return {
        top: row.top - viewport.top,
        bottom: row.bottom - viewport.top,
        viewportHeight: scroller.clientHeight,
        center: (row.top + row.bottom) / 2 - viewport.top,
      };
    });
  // Navigation centers within the app's visible region, which excludes its
  // chrome/padding. Require a fully visible target in the viewport's middle
  // third, then capture its settled offset instead of inventing an exact center.
  await expect
    .poll(
      async () => {
        const placement = await captureJumpPlacement();
        return (
          placement.top >= 0 &&
          placement.bottom <= placement.viewportHeight &&
          placement.center >= placement.viewportHeight / 3 &&
          placement.center <= (placement.viewportHeight * 2) / 3
        );
      },
      { timeout: 5000 },
    )
    .toBe(true);
  await waitForStableLayout("app-jump");
  const jumpPlacement = await captureJumpPlacement();
  await info.attach("incoming-app-jump-placement", {
    body: JSON.stringify(jumpPlacement),
    contentType: "application/json",
  });
  expect(jumpPlacement.top).toBeGreaterThanOrEqual(0);
  expect(jumpPlacement.bottom).toBeLessThanOrEqual(
    jumpPlacement.viewportHeight,
  );
  expect(jumpPlacement.center).toBeGreaterThanOrEqual(
    jumpPlacement.viewportHeight / 3,
  );
  expect(jumpPlacement.center).toBeLessThanOrEqual(
    (jumpPlacement.viewportHeight * 2) / 3,
  );
  const orderAfterPosition = await captureFixtureOrder();
  expect(orderAfterPosition.order).toEqual(expectedOrder);
  const assertOffscreenBaseline = async () => {
    const viewport = await timeline.boundingBox();
    const aboveBox = await aboveInline.boundingBox();
    const belowBox = await belowInline.boundingBox();
    if (!viewport || !aboveBox || !belowBox)
      throw new Error("Missing above/below reading geometry");
    expect(aboveBox.y + aboveBox.height).toBeLessThanOrEqual(viewport.y);
    expect(belowBox.y).toBeGreaterThanOrEqual(viewport.y + viewport.height);
    const bottomGap = await timeline.evaluate(
      (element) =>
        element.scrollHeight - element.scrollTop - element.clientHeight,
    );
    expect(bottomGap).toBeGreaterThan(32);
    return { viewport, aboveBox, belowBox, bottomGap };
  };
  await assertOffscreenBaseline();
  const main = page.getByTestId("message-composer").filter({
    has: page.locator(
      '[data-testid="send-to-thread"]:not([data-thread-routing-head])',
    ),
  });
  const editor = main.getByTestId("message-input");
  const draft = "Keep this exact draft and middle caret";
  await editor.fill(draft);
  await editor.evaluate((element) => {
    element.focus();
    const node = document
      .createTreeWalker(element, NodeFilter.SHOW_TEXT)
      .nextNode();
    if (!node) throw new Error("Missing authored text node");
    const range = document.createRange();
    range.setStart(node, 7);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await waitForStableLayout("focused");
  const baselineBoxes = await assertOffscreenBaseline();
  const readingAnchor = await timeline.evaluate((container) => {
    const viewport = container.getBoundingClientRect();
    const rows = [
      ...container.querySelectorAll<HTMLElement>(
        '[data-testid="message-row"][data-message-id]',
      ),
    ]
      .filter((row) => {
        const rect = row.getBoundingClientRect();
        return rect.bottom > viewport.top && rect.top < viewport.bottom;
      })
      .sort(
        (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
      );
    return rows[0]?.dataset.messageId;
  });
  if (!readingAnchor) throw new Error("Missing first visible reading anchor");
  const capture = () =>
    editor.evaluate((element, anchorId) => {
      const row = document.querySelector(
        `[data-testid="message-row"][data-message-id="${anchorId}"]`,
      );
      const scroller = row?.closest('[data-testid="message-timeline"]');
      if (!(row instanceof HTMLElement) || !(scroller instanceof HTMLElement))
        throw new Error("Reading anchor left the mounted window");
      const selection = window.getSelection();
      return {
        top: row.getBoundingClientRect().top,
        scrollTop: scroller.scrollTop,
        focused: document.activeElement === element,
        text: element.textContent,
        anchorText: selection?.anchorNode?.textContent,
        anchorOffset: selection?.anchorOffset,
        focusText: selection?.focusNode?.textContent,
        focusOffset: selection?.focusOffset,
        collapsed: selection?.isCollapsed,
      };
    }, readingAnchor);
  const before = await capture();
  expect(before.focused).toBe(true);
  expect(before.text).toBe(draft);
  expect(before.anchorOffset).toBe(7);
  expect(before.collapsed).toBe(true);
  const snapshots = [];
  for (const [index, parent] of [ids.above, ids.below, ids.closed].entries()) {
    const arrivalBoxes = await assertOffscreenBaseline();
    const beforeArrival = await capture();
    await page.evaluate(
      ({ parent, index, pubkey }) =>
        window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__?.({
          id: (11000 + index).toString(16).padStart(64, "0"),
          parentEventId: parent,
          content: `Incoming scoped reply ${index}`,
          pubkey,
          createdAt: Math.floor(Date.now() / 1000) + 100 + index,
          channelName: "general",
        }),
      { parent, index, pubkey: TEST_IDENTITIES.bob.pubkey },
    );
    const summary = timeline.locator(
      `[data-testid="message-thread-summary"][data-thread-head-id="${parent}"]`,
    );
    await expect(summary).toHaveAttribute("data-unseen", "true");
    await expect(summary).toContainText(
      parent === ids.closed ? "1 reply" : "2 replies",
    );
    // Check visual anchoring, not raw scrollTop: height growth above may require exact compensation.
    for (let frame = 0; frame < 12; frame++) {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      const current = await capture();
      snapshots.push({ parent, arrivalBoxes, ...current });
      expect(Math.abs(current.top - before.top)).toBeLessThanOrEqual(1);
      if (parent !== ids.above) {
        expect(
          Math.abs(current.scrollTop - beforeArrival.scrollTop),
        ).toBeLessThanOrEqual(1);
      }
      expect({
        ...current,
        top: before.top,
        scrollTop: before.scrollTop,
      }).toEqual(before);
    }
  }
  const closedSummary = timeline.locator(
    `[data-testid="message-thread-summary"][data-thread-head-id="${ids.closed}"]`,
  );
  await expect(closedSummary).toHaveAttribute("aria-expanded", "false");
  await expect(closedSummary).toContainText("1 new");
  await expect(
    timeline.locator(
      `[data-testid="inline-thread"][data-thread-head-id="${ids.closed}"]`,
    ),
  ).toHaveCount(0);
  await info.attach("incoming-reader-anchor-and-selection", {
    body: JSON.stringify({
      before,
      baselineBoxes,
      readingAnchor,
      snapshots,
      orderBeforePosition,
      orderAfterPosition,
      jumpPlacement,
      setupSamples,
    }),
    contentType: "application/json",
  });
});

test("inline replies, scoped sends, saved expansion and side panel coexist", async ({
  page,
}) => {
  await installMockBridge(page, {
    searchProfiles: [
      { pubkey: "deadbeef".repeat(8), displayName: "Nora", isAgent: false },
      {
        pubkey: TEST_IDENTITIES.bob.pubkey,
        displayName: "Alex",
        isAgent: false,
      },
    ],
  });
  const ready = async () => {
    await page.getByTestId("channel-general").click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
            channelName: "general",
          }),
        ),
      )
      .toBe(true);
    await waitForMockChannelHeadReady(
      page,
      "general",
      "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
    );
  };
  await page.goto("/");
  await ready();
  // Exercise the explicit-collapse flow independently of Smart defaults.
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByTestId("settings-nav-appearance").click();
  await page.getByTestId("thread-display-channels-collapsed").click();
  await page.getByTestId("thread-display-replies-expanded").click();
  await page.getByTestId("settings-back-to-app").click();
  await page.getByTestId("channel-random").click();
  await ready();
  let tick = Math.floor(Date.now() / 1000) + 30;
  const fixtures: {
    content: string;
    parentEventId?: string;
    id: string;
    pubkey: string;
    createdAt: number;
  }[] = [];
  const emit = async (content: string, parentEventId?: string) => {
    const input = {
      content,
      parentEventId,
      id: (1000 + fixtures.length).toString(16).padStart(64, "0"),
      pubkey: TEST_IDENTITIES.bob.pubkey,
      createdAt: tick++,
    };
    fixtures.push(input);
    return page.evaluate((input) => {
      if (!window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__)
        throw new Error("Missing emitter");
      return window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__({
        ...input,
        channelName: "general",
      });
    }, input);
  };
  const root = await emit("Release plan — discuss without leaving the channel");
  const child = await emit(
    "Keep the signed build and rollback together.",
    root.id,
  );
  await emit("Nested detail: the notarization receipt is attached.", child.id);
  await emit("The sidebar can stay open independently.", root.id);
  const other = await emit("Another topic for the side panel");
  await emit(
    "This panel must not change when an inline reply sends.",
    other.id,
  );
  const fresh = await emit("A new topic with no replies yet");
  const toggle = (id: string) =>
    page.locator(
      `[data-testid="message-thread-summary"][data-thread-head-id="${id}"]`,
    );
  const inline = (id: string) =>
    page.locator(`[data-testid="inline-thread"][data-thread-head-id="${id}"]`);
  const side = page.getByTestId("message-thread-panel");
  await expect(toggle(root.id)).toHaveAttribute("aria-expanded", "false");
  await toggle(root.id).click();
  await expect(inline(root.id)).toContainText(
    "Nested detail: the notarization receipt is attached.",
  );
  await expect(side).toHaveCount(0);
  await inline(root.id).getByTestId("message-input").focus();
  await page.mouse.move(5, 5);
  await expect(
    inline(root.id).getByTestId(`message-action-bar-${child.id}`),
  ).toHaveCSS("opacity", "0");
  fs.mkdirSync(shots, { recursive: true });
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${shots}/expanded-main-channel.png` });

  await page
    .locator(
      `[data-testid="open-thread-side-panel"][data-thread-head-id="${other.id}"]`,
    )
    .click();
  await expect(side).toContainText("Another topic for the side panel");
  const box = inline(root.id).getByTestId("message-input");
  await box.fill("Inline reply stays with the release plan");
  await inline(root.id).getByTestId("send-message").click();
  await expect(inline(root.id)).toContainText(
    "Inline reply stays with the release plan",
  );
  const lastParent = () =>
    page.evaluate(() => {
      const call = [...(window.__BUZZ_E2E_COMMAND_PAYLOADS__ ?? [])]
        .reverse()
        .find((entry) => entry.command === "send_channel_message");
      return (call?.payload as { parentEventId?: string } | undefined)
        ?.parentEventId;
    });
  await expect.poll(lastParent).toBe(root.id);
  // The accepted queue card drains asynchronously and changes the virtual row
  // height. Establish its settled pointer surface before the next interaction.
  await expect(
    inline(root.id)
      .getByRole("article", { name: "Queued message" })
      .filter({ hasText: "Inline reply stays with the release plan" }),
  ).toHaveCount(0);
  const acceptedIds = () =>
    page.evaluate(() =>
      (window.__BUZZ_E2E_COMMAND_PAYLOADS__ ?? [])
        .filter((call) => call.command === "publish_queued_message")
        .map(
          (call) =>
            (call.payload as { event: { id: string; content: string } }).event,
        )
        .filter(
          (event) =>
            event.content === "Inline reply stays with the release plan",
        )
        .map((event) => event.id),
    );
  await expect.poll(acceptedIds).toHaveLength(1);
  const [acceptedId] = await acceptedIds();
  if (!acceptedId) throw new Error("Missing native accepted event identity");
  expect(acceptedId).toMatch(/^[a-f0-9]{64}$/);
  const acceptedRow = inline(root.id)
    .getByTestId("message-row")
    .filter({ hasText: "Inline reply stays with the release plan" });
  await expect(acceptedRow).toHaveCount(1);
  await expect(acceptedRow).toHaveAttribute("data-message-id", acceptedId);
  const childRow = inline(root.id).locator(`[data-message-id="${child.id}"]`);
  await childRow.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      childRow.evaluate(async (element) => {
        const scroller = element.closest('[data-testid="message-timeline"]');
        if (!(scroller instanceof HTMLElement))
          throw new Error("Missing owning timeline");
        const samples = [];
        for (let frame = 0; frame < 8; frame++) {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
          const rect = element.getBoundingClientRect();
          samples.push([
            rect.x,
            rect.y,
            rect.width,
            rect.height,
            scroller.scrollTop,
            Number(scroller.dataset.virtuaEstimateCallCount),
          ]);
        }
        return samples.every((sample) =>
          sample.every(
            (value, index) => Math.abs(value - samples[0][index]) < 0.5,
          ),
        );
      }),
    )
    .toBe(true);
  await childRow.hover();
  await expect(
    inline(root.id).getByTestId(`message-action-bar-${child.id}`),
  ).toHaveCSS("opacity", "1");
  const childReply = inline(root.id).getByTestId(`reply-message-${child.id}`);
  // A settled obstruction is a product failure, not permission to force a click.
  expect(
    await childReply.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        rect.x + rect.width / 2,
        rect.y + rect.height / 2,
      );
      return hit !== null && element.contains(hit);
    }),
  ).toBe(true);
  await childReply.click();
  await box.fill("A nested reply keeps its actual parent");
  await inline(root.id).getByTestId("send-message").click();
  await expect.poll(lastParent).toBe(child.id);
  await expect(inline(root.id)).toContainText(
    "A nested reply keeps its actual parent",
  );
  await expect(side).toContainText("Another topic for the side panel");
  await page.screenshot({ path: `${shots}/inline-and-side-panel.png` });
  await side.getByRole("button", { name: "Close panel", exact: true }).click();

  // The same inline path can create the first reply, without opening a panel.
  await toggle(fresh.id).click();
  await expect(inline(fresh.id)).not.toContainText("No replies yet.");
  await inline(fresh.id)
    .getByTestId("message-input")
    .fill("First reply from the channel");
  await inline(fresh.id).getByTestId("send-message").click();
  await expect.poll(lastParent).toBe(fresh.id);
  await expect(inline(fresh.id)).toContainText("First reply from the channel");
  await expect(side).toHaveCount(0);
  await toggle(fresh.id).click();

  await page.getByTestId("channel-random").click();
  await ready();
  await expect(toggle(root.id)).toHaveAttribute("aria-expanded", "true");
  await expect(inline(root.id)).toContainText(
    "Keep the signed build and rollback together.",
  );
  const restart = async () => {
    await page.reload();
    await page.waitForFunction(
      () =>
        typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function" &&
        Boolean(window.__BUZZ_E2E_QUERY_CLIENT__),
    );
    await page.evaluate(async (fixtures) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      const client = window.__BUZZ_E2E_QUERY_CLIENT__;
      if (!emit || !client)
        throw new Error("Missing mock history after reload");
      for (const input of fixtures) emit({ ...input, channelName: "general" });
      // Re-read the primed mock history rather than requiring a live echo to
      // arrive after the new channel listener has attached.
      await client.invalidateQueries({
        queryKey: ["channel-messages", "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50"],
        exact: true,
      });
    }, fixtures);
    await ready();
    await expect(
      page.locator(
        `article[data-testid="message-row"][data-message-id="${root.id}"]`,
      ),
    ).toHaveCount(1);
  };
  await restart();
  await expect(toggle(root.id)).toHaveAttribute("aria-expanded", "true");
  await expect(inline(root.id)).toContainText(
    "Nested detail: the notarization receipt is attached.",
  );
  await toggle(root.id).click();
  await emit("A newer unread reply must not reopen a saved collapse.", root.id);
  await expect(inline(root.id)).toHaveCount(0);
  await restart();
  await expect(toggle(root.id)).toHaveAttribute("aria-expanded", "false");
  await expect(inline(root.id)).toHaveCount(0);
  await page.screenshot({ path: `${shots}/collapsed-after-reload.png` });
  await page.setViewportSize({ width: 430, height: 900 });
  await toggle(root.id).click();
  await expect(inline(root.id)).toContainText(
    "Nested detail: the notarization receipt is attached.",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page
    .locator(`[data-testid="message-row"][data-message-id="${root.id}"]`)
    .first()
    .scrollIntoViewIfNeeded();
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${shots}/narrow-inline.png` });
});

test("large inline threads count hidden replies and show all in one action", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
          channelName: "general",
        }),
      ),
    )
    .toBe(true);
  await waitForMockChannelHeadReady(
    page,
    "general",
    "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
  );
  const rootId = (3000).toString(16).padStart(64, "0");
  await page.evaluate(
    ({ rootId, pubkey }) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing emitter");
      const now = Math.floor(Date.now() / 1000) + 1;
      emit({
        channelName: "general",
        id: rootId,
        content: "A longer engineering discussion",
        pubkey,
        createdAt: now,
      });
      for (let index = 0; index < 55; index++)
        emit({
          channelName: "general",
          id: (3001 + index).toString(16).padStart(64, "0"),
          content: `Engineering reply ${index}`,
          parentEventId: rootId,
          pubkey,
          createdAt: now + index + 1,
        });
    },
    { rootId, pubkey: TEST_IDENTITIES.bob.pubkey },
  );
  await page
    .locator(
      `[data-testid="message-thread-summary"][data-thread-head-id="${rootId}"]`,
    )
    .click();
  const inline = page.locator(
    `[data-testid="inline-thread"][data-thread-head-id="${rootId}"]`,
  );
  await expect(inline.getByTestId("message-row")).toHaveCount(8);
  await expect(
    inline.getByText("Engineering reply 54", { exact: true }),
  ).toHaveCount(0);
  await expect(inline.getByTestId("inline-thread-hidden-count")).toHaveText(
    "47 more replies",
  );
  await inline.getByRole("button", { name: /^Show all 55 replies\b/ }).click();
  await expect(inline.getByTestId("message-row")).toHaveCount(55);
  await expect(
    inline.getByText("Engineering reply 54", { exact: true }),
  ).toBeVisible();
});

test("inline channel rows retain search match and active result highlighting", async ({
  page,
}) => {
  await installMockBridge(page);
  await page.goto("/");
  await page.getByTestId("channel-general").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
          channelName: "general",
        }),
      ),
    )
    .toBe(true);
  await waitForMockChannelHeadReady(
    page,
    "general",
    "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
  );
  const needle = "InlineSearchNeedle";
  const root = await page.evaluate(
    (content) =>
      window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__!({
        channelName: "general",
        content,
        createdAt: Math.floor(Date.now() / 1000) + 10,
      }),
    needle,
  );
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("search-dialog-input").fill(needle);
  const result = page
    .getByTestId("search-results")
    .getByRole("option")
    .filter({ hasText: needle });
  await expect(result).toBeVisible();
  await result.click();
  const row = page
    .getByTestId("message-timeline")
    .locator(`[data-message-id="${root.id}"]`);
  await expect(row.locator("mark")).toHaveText(needle);
  await expect
    .poll(() =>
      row.evaluate((element) =>
        Boolean(element.closest('[class*="before:bg-primary"]')),
      ),
    )
    .toBe(true);
  await page.screenshot({ path: `${shots}/inline-search.png` });
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`Reply reveals and focuses an off-screen composer (${reducedMotion})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.emulateMedia({ reducedMotion });
    await installMockBridge(page);
    await page.addInitScript(() => {
      const scroll = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (
        this: Element,
        options?: boolean | ScrollIntoViewOptions,
      ) {
        // Root's 12.0 ruling: the reveal scrolls the whole composer form
        // (Send included), no longer the editor alone. Record on the editor
        // either way, since that is what this test inspects.
        const testid = this.getAttribute("data-testid");
        const editor =
          testid === "message-input"
            ? this
            : testid === "message-composer"
              ? this.querySelector('[data-testid="message-input"]')
              : null;
        if (
          editor &&
          options &&
          typeof options === "object" &&
          options.behavior
        ) {
          editor.setAttribute("data-reply-scroll-behavior", options.behavior);
        }
        scroll.call(this, options);
      };
    });
    await page.goto("/");
    await page.getByTestId("channel-general").click();
    await waitForMockChannelHeadReady(
      page,
      "general",
      "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
    );

    const root = "a1".repeat(32);
    const child = "a2".repeat(32);
    await page.evaluate(
      ({ root, child }) => {
        const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
        if (!emit) throw new Error("Missing mock emitter");
        const createdAt = Math.floor(Date.now() / 1000);
        emit({
          id: root,
          channelName: "general",
          createdAt,
          content: "Reply viewport thread",
        });
        emit({
          id: child,
          channelName: "general",
          createdAt: createdAt + 1,
          parentEventId: root,
          content: "Early reply target",
        });
        for (let i = 0; i < 7; i++) {
          emit({
            channelName: "general",
            parentEventId: root,
            createdAt: createdAt + 2 + i,
            content: Array.from(
              { length: 6 },
              (_, j) => `Reply ${i}, paragraph ${j}`,
            ).join("\n\n"),
          });
        }
      },
      { root, child },
    );

    const summary = page.locator(
      `[data-testid="message-thread-summary"][data-thread-head-id="${root}"]`,
    );
    if ((await summary.getAttribute("aria-expanded")) !== "true") {
      await summary.click();
    }
    const inline = page.locator(
      `[data-testid="inline-thread"][data-thread-head-id="${root}"]`,
    );
    const editor = inline.getByTestId("message-input");
    const target = inline.locator(`[data-message-id="${child}"]`);
    await target.scrollIntoViewIfNeeded();
    await target.hover();
    await expect(target).toBeInViewport();
    await expect(editor).not.toBeInViewport();
    await expect(editor).not.toBeFocused();

    // The Reply is a hover-only control: Playwright's click hit-tests before it
    // moves the pointer and never re-hovers between retries. With motion on,
    // rows can still move after the first hover (entrance animation, the
    // inline thread expanding), leaving the pointer off the target row (lane
    // d121 u2-1434 / u2-diag1434: no-preference only; the timeline was quiet
    // while Playwright cycled its alignment retries). Wait until the row has
    // stopped moving, then hover it again right before the click.
    await expect
      .poll(() =>
        target.evaluate(async (row) => {
          const top = row.getBoundingClientRect().top;
          for (let frame = 0; frame < 2; frame++)
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
          return Math.abs(row.getBoundingClientRect().top - top) <= 0.5;
        }),
      )
      .toBe(true);
    await target.hover();
    await inline.getByTestId(`reply-message-${child}`).click();
    await expect(inline.getByTestId("reply-target")).toContainText(
      "Early reply target",
    );
    await expect(editor).toHaveAttribute(
      "data-reply-scroll-behavior",
      reducedMotion === "reduce" ? "instant" : "smooth",
    );
    await expect(editor).toBeInViewport({ ratio: 0.9 });
    await expect(editor).toBeFocused();

    // Activate the root's Reply from the keyboard. The root row (with its
    // expanded replies) is taller than the viewport and the timeline keeps
    // the hovered row and focused draft still against synthetic scrolls, so
    // a pointer click here races the driver's scroll-into-view against that
    // anchoring and can land on the composer dock or channel header.
    const rootRow = page.locator(`[data-message-id="${root}"]`);
    const rootReply = rootRow.getByTestId(`reply-message-${root}`);
    await expect(rootReply).toBeAttached();
    await rootReply.focus();
    await rootReply.press("Enter");
    const panelEditor = page
      .getByTestId("message-thread-panel")
      .getByTestId("message-input");
    await expect(panelEditor).toBeInViewport({ ratio: 0.9 });
    await expect(panelEditor).toBeFocused();
  });
}

// Bead buzz-lanes-g1d: while the reader holds a tall row (hover or a focused
// inline draft), a programmatic scrollIntoView must land its target between
// the floating channel header and the composer, and keep it there.
for (const holder of ["hovered row", "focused draft"] as const) {
  test(`scrollIntoView reveals a tall row's control while the reader holds it (${holder})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installMockBridge(page);
    await page.goto("/");
    await page.getByTestId("channel-general").click();
    await waitForMockChannelHeadReady(
      page,
      "general",
      "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
    );

    const root = "b1".repeat(32);
    await page.evaluate((root) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing mock emitter");
      const createdAt = Math.floor(Date.now() / 1000);
      emit({
        id: root,
        channelName: "general",
        createdAt,
        content: "Scroll ownership thread",
      });
      for (let i = 0; i < 7; i++) {
        emit({
          channelName: "general",
          parentEventId: root,
          createdAt: createdAt + 1 + i,
          content: Array.from(
            { length: 6 },
            (_, j) => `Owned reply ${i}, paragraph ${j}`,
          ).join("\n\n"),
        });
      }
    }, root);

    const summary = page.locator(
      `[data-testid="message-thread-summary"][data-thread-head-id="${root}"]`,
    );
    await expect(summary).toBeVisible();
    if ((await summary.getAttribute("aria-expanded")) !== "true") {
      await summary.click();
    }
    const inline = page.locator(
      `[data-testid="inline-thread"][data-thread-head-id="${root}"]`,
    );
    const rootRow = page.locator(`[data-message-id="${root}"]`).first();
    const rootReply = rootRow.getByTestId(`reply-message-${root}`);
    await expect(inline).toBeVisible();

    // Hold the row the way a reader does, with the root's Reply off-screen
    // above the header.
    const timeline = page.getByTestId("message-timeline");
    const box = await timeline.boundingBox();
    if (!box) throw new Error("Missing timeline");
    if (holder === "focused draft") {
      await inline.getByTestId("message-input").click();
      await expect(inline.getByTestId("message-input")).toBeFocused();
    }
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect
      .poll(async () => {
        const reply = await rootReply.boundingBox();
        if (reply && reply.y + reply.height > box.y) {
          await page.mouse.wheel(0, 240);
        }
        return reply ? reply.y + reply.height <= box.y : false;
      })
      .toBe(true);
    // Bead buzz-lanes-2q6 (12.1): both holders reveal FROM THE LIVE BOTTOM,
    // where the header scroll padding is off and the post-reveal header
    // correction must clear the header. Drive there deterministically (the
    // root's Reply stays above the view: the thread is far taller than it).
    const distFromBottom = () =>
      page
        .getByTestId("message-timeline")
        .evaluate(
          (element) =>
            element.scrollHeight - element.clientHeight - element.scrollTop,
        );
    await expect
      .poll(async () => {
        if ((await distFromBottom()) > 32) await page.mouse.wheel(0, 2000);
        return distFromBottom();
      })
      .toBeLessThanOrEqual(32);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 4);

    // Diagnostic context for a failure (12.0 lane d120-eg-is: hovered 4/4
    // landed at the scroller top): the scroll padding in force at the reveal.
    const atReveal = await rootReply.evaluate((button) => {
      const scroller = button.closest<HTMLElement>(
        '[data-testid="message-timeline"]',
      );
      const state = (when: string) =>
        scroller
          ? `${when}: st=${Math.round(scroller.scrollTop)} dist=${Math.round(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop)} pad='${scroller.style.scrollPaddingTop}' computed=${getComputedStyle(scroller).scrollPaddingTop}`
          : "no scroller";
      // Read in the same task as the reveal: no gap for a snap-back.
      const dist = scroller
        ? scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
        : Number.NaN;
      const before = state("before");
      button.scrollIntoView({ block: "nearest" });
      return { text: `${before}; ${state("after")}`, dist };
    });
    // Review REVIEW-121-STACK-SONNET: 'from the live bottom' is proven, not
    // assumed.
    expect(
      atReveal.dist,
      `the reveal starts at the live bottom; ${atReveal.text}`,
    ).toBeLessThanOrEqual(32);
    await page.waitForTimeout(500);

    const placement = await rootReply.evaluate((button) => {
      const scroller = button.closest<HTMLElement>(
        '[data-testid="message-timeline"]',
      );
      const overlay = document.querySelector<HTMLElement>(
        '[data-testid="channel-composer-overlay"]',
      );
      if (!scroller || !overlay) return "missing";
      const rect = button.getBoundingClientRect();
      const headerBottom =
        scroller.getBoundingClientRect().top +
        Number.parseFloat(getComputedStyle(scroller).paddingTop);
      const composerTop = overlay.getBoundingClientRect().top;
      const hit = document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
      );
      // The hover-only action bar ignores the pointer, so the hit lands on
      // its row; anything else at that point (header, composer) covers it.
      const row = button.closest("[data-message-id]");
      return rect.top >= headerBottom - 0.5 &&
        rect.bottom <= composerTop + 0.5 &&
        hit !== null &&
        scroller.contains(hit) &&
        row?.contains(hit)
        ? "visible"
        : `top=${Math.round(rect.top)} bottom=${Math.round(rect.bottom)} header=${Math.round(headerBottom)} composer=${Math.round(composerTop)} now: st=${Math.round(scroller.scrollTop)} pad='${scroller.style.scrollPaddingTop}'`;
    });
    expect(placement, atReveal.text).toBe("visible");
  });
}

// Bead buzz-lanes-ec2: Reply on an inline-thread message whose composer sits
// under the floating composer dock reveals both the composer and the
// replied-to message between the channel header and the dock. Contract
// changed by root's 12.0 ruling: the WHOLE composer form (editor and toolbar,
// Send included), not only the editor line, must clear the dock, and Send's
// centre must hit-test to Send.
for (const mode of ["pointer", "keyboard", "tall dock"] as const) {
  test(`Reply reveals its composer and target above the composer dock (${mode})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installMockBridge(page);
    await page.goto("/");
    await page.getByTestId("channel-general").click();
    await waitForMockChannelHeadReady(
      page,
      "general",
      "9a1657ac-f7aa-5db0-b632-d8bbeb6dfb50",
    );

    const root = "c1".repeat(32);
    await page.evaluate((root) => {
      const emit = window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__;
      if (!emit) throw new Error("Missing mock emitter");
      const createdAt = Math.floor(Date.now() / 1000);
      emit({
        id: root,
        channelName: "general",
        createdAt,
        content: "Reveal root",
      });
      for (let i = 0; i < 6; i++) {
        emit({
          channelName: "general",
          parentEventId: root,
          createdAt: createdAt + 1 + i,
          content: Array.from(
            { length: 4 },
            (_, j) => `Reveal reply ${i}, paragraph ${j}`,
          ).join("\n\n"),
        });
      }
    }, root);

    const summary = page.locator(
      `[data-testid="message-thread-summary"][data-thread-head-id="${root}"]`,
    );
    await expect(summary).toBeVisible({ timeout: 15_000 });
    if ((await summary.getAttribute("aria-expanded")) !== "true") {
      await summary.click();
    }
    if (mode === "tall dock") {
      await page
        .getByTestId("channel-composer-overlay")
        .getByTestId("message-input")
        .fill("Tall dock line one.\nLine two.\nLine three.\nLine four.");
    }
    const inline = page.locator(
      `[data-testid="inline-thread"][data-thread-head-id="${root}"]`,
    );
    const editor = inline.getByTestId("message-input");
    const target = inline.getByTestId("message-row").last();
    await expect(target).toContainText("Reveal reply 5");

    // Wheel until the inline composer sits under the dock, its target above.
    const timeline = page.getByTestId("message-timeline");
    const box = await timeline.boundingBox();
    if (!box) throw new Error("Missing timeline");
    await page.mouse.move(box.x + box.width / 2, box.y + 200);
    const dockTop = () =>
      page
        .getByTestId("channel-composer-overlay")
        .evaluate((el) => el.getBoundingClientRect().top);
    await expect
      .poll(async () => {
        const rect = await editor.boundingBox();
        const dock = await dockTop();
        if (!rect) return false;
        const delta = rect.y + rect.height / 2 - (dock + 40);
        if (Math.abs(delta) > 8) await page.mouse.wheel(0, delta);
        return Math.abs(delta) <= 8;
      })
      .toBe(true);
    await expect(editor).not.toBeFocused();

    const reply = target.locator('[data-testid^="reply-message-"]').first();
    await target.hover();
    if (mode === "keyboard") {
      await reply.focus();
      await page.keyboard.press("Enter");
    } else {
      await reply.click();
    }
    await expect(editor).toBeFocused();

    const placement = () =>
      page.evaluate(() => {
        const inlineThread = document.querySelector(
          '[data-testid="inline-thread"][data-thread-head-id="' +
            "c1".repeat(32) +
            '"]',
        );
        const scroller = document.querySelector<HTMLElement>(
          '[data-testid="message-timeline"]',
        );
        const dock = document.querySelector(
          '[data-testid="channel-composer-overlay"]',
        );
        const composer = inlineThread?.querySelector(
          '[data-testid="message-composer"]',
        );
        const send = composer?.querySelector('[data-testid="send-message"]');
        const rows = inlineThread?.querySelectorAll(
          '[data-testid="message-row"]',
        );
        const row = rows?.[rows.length - 1];
        if (!scroller || !dock || !composer || !send || !row) return "missing";
        const headerBottom =
          scroller.getBoundingClientRect().top +
          Number.parseFloat(getComputedStyle(scroller).paddingTop);
        const dockTopPx = dock.getBoundingClientRect().top;
        const fits = (el: Element) => {
          const r = el.getBoundingClientRect();
          return r.top >= headerBottom - 1 && r.bottom <= dockTopPx + 1;
        };
        const sendRect = send.getBoundingClientRect();
        // Send is disabled in an empty composer (pointer-events: none); lift
        // that for the probe so the hit shows what really covers Send.
        const pointerEvents = (send as HTMLElement).style.pointerEvents;
        (send as HTMLElement).style.pointerEvents = "auto";
        const hit = document.elementFromPoint(
          sendRect.left + sendRect.width / 2,
          sendRect.top + sendRect.height / 2,
        );
        (send as HTMLElement).style.pointerEvents = pointerEvents;
        return fits(composer) && fits(row) && hit && send.contains(hit)
          ? "both visible"
          : `composer=${Math.round(composer.getBoundingClientRect().top)}-${Math.round(composer.getBoundingClientRect().bottom)} sendHit=${hit?.getAttribute("data-testid") ?? hit?.tagName} row=${Math.round(row.getBoundingClientRect().top)}-${Math.round(row.getBoundingClientRect().bottom)} header=${Math.round(headerBottom)} dock=${Math.round(dockTopPx)}`;
      });
    await expect.poll(placement, { timeout: 4_000 }).toBe("both visible");
  });
}
