import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
} from "@playwright/test";

import { installMockBridge } from "./bridge";

/**
 * Cross-release compatibility harness: each release's e2e dist is served
 * from its own static server (so each is a separate origin, like separate
 * installs), and the mock bridge's persisted store (localStorage: the
 * channel-head cache `buzz-e2e-channel-head:*`, read state, settings) is
 * carried from one cold launch to the next by export / seed.
 *
 * Dists come from env (`BUZZ_COMPAT_DIST_124`, `_123`, `_122`); 12.4 falls
 * back to this checkout's `dist`. A missing dist skips the dependent test.
 */
export const COMPAT_DISTS = {
  "12.4":
    process.env.BUZZ_COMPAT_DIST_124 ??
    fileURLToPath(new URL("../../dist", import.meta.url)),
  "12.3": process.env.BUZZ_COMPAT_DIST_123 ?? null,
  "12.2": process.env.BUZZ_COMPAT_DIST_122 ?? null,
} as const;
export type CompatRelease = keyof typeof COMPAT_DISTS;

export function distAvailable(release: CompatRelease): boolean {
  const dir = COMPAT_DISTS[release];
  return !!dir && fs.existsSync(path.join(dir, "index.html"));
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
};

export type ServedDist = { origin: string; close: () => Promise<void> };

/** Serve a dist read-only on 127.0.0.1, on a random free port in 7000–9999. */
export async function serveDist(dir: string): Promise<ServedDist> {
  const root = path.resolve(dir);
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) {
      response.writeHead(403).end();
      return;
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory())
      file = path.join(root, "index.html");
    response.writeHead(200, {
      "content-type":
        TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    fs.createReadStream(file).pipe(response);
  });
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const port = 7000 + Math.floor(Math.random() * 3000);
    const listening = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (listening)
      return {
        origin: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      };
  }
  throw new Error("No free port in 7000–9999 for a compat dist server");
}

export type Store = Record<string, string>;
export type HeadEntry = {
  channelId: string;
  events: unknown[];
  savedAt: number;
  lastVisitedAt: number;
};

export const HEAD_KEY_PREFIX = "buzz-e2e-channel-head:";

export async function exportStore(page: Page): Promise<Store> {
  return page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
}

export function headKey(store: Store): string {
  const keys = Object.keys(store).filter((key) =>
    key.startsWith(HEAD_KEY_PREFIX),
  );
  expect(keys, "exactly one channel-head cache scope").toHaveLength(1);
  return keys[0];
}

export function heads(store: Store): HeadEntry[] {
  return JSON.parse(store[headKey(store)] ?? "[]") as HeadEntry[];
}

export type Launch = {
  context: BrowserContext;
  page: Page;
  pageErrors: string[];
  close: () => Promise<void>;
};

/**
 * Cold-launch a release: a fresh browser context (no shared storage) on the
 * release's own origin, the mock bridge installed, and `store` seeded into
 * localStorage before the app boots (once; reloads keep the app's writes).
 */
export async function coldLaunch(
  browser: Browser,
  release: CompatRelease,
  {
    store,
    mock,
  }: {
    store?: Store;
    mock?: Record<string, unknown>;
  } = {},
): Promise<Launch> {
  const dir = COMPAT_DISTS[release];
  if (!dir) throw new Error(`No dist for ${release}`);
  const served = await serveDist(dir);
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await installMockBridge(page);
  await page.addInitScript(
    ({ seed, mockOverrides }) => {
      if (seed && !sessionStorage.getItem("buzz-compat-seeded")) {
        for (const [key, value] of Object.entries(seed))
          localStorage.setItem(key, value);
        sessionStorage.setItem("buzz-compat-seeded", "1");
      }
      if (mockOverrides) {
        const testWindow = window as Window & {
          __BUZZ_E2E__?: { mock?: Record<string, unknown> };
        };
        testWindow.__BUZZ_E2E__ = {
          ...testWindow.__BUZZ_E2E__,
          mock: { ...testWindow.__BUZZ_E2E__?.mock, ...mockOverrides },
        };
      }
    },
    { seed: store ?? null, mockOverrides: mock ?? null },
  );
  await page.goto(`${served.origin}/`);
  await expect(page.getByTestId("channel-general")).toBeVisible({
    timeout: 30_000,
  });
  return {
    context,
    page,
    pageErrors,
    close: async () => {
      await context.close();
      await served.close();
    },
  };
}

export async function waitForLive(page: Page, channelName: string) {
  await expect
    .poll(
      () =>
        page.evaluate(
          (name) =>
            window.__BUZZ_E2E_HAS_MOCK_LIVE_SUBSCRIPTION__?.({
              channelName: name,
            }) ?? false,
          channelName,
        ),
      { timeout: 20_000 },
    )
    .toBe(true);
}

export async function openChannel(page: Page, channel: string) {
  await page.getByTestId(`channel-${channel}`).click();
  await expect(page.getByTestId("chat-title")).toHaveText(channel);
}

/** A row only this launch's relay ever had: it can come back only from a saved head. */
export function headMarker(channel: string) {
  return `compat saved head ${channel}`;
}

/**
 * Put a marker row in each channel's relay, then visit each: the visit's
 * window fetch includes the marker, so the head it saves does too.
 */
export async function visitWithMarkers(
  page: Page,
  channels: readonly string[],
) {
  await page.waitForFunction(
    () => typeof window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__ === "function",
  );
  for (const channel of channels)
    await page.evaluate(
      ({ channelName, content }) =>
        window.__BUZZ_E2E_EMIT_MOCK_MESSAGE__?.({ channelName, content }),
      { channelName: channel, content: headMarker(channel) },
    );
  for (const channel of channels) {
    await openChannel(page, channel);
    await waitForLive(page, channel);
    await expect(page.getByText(headMarker(channel))).toBeVisible();
  }
}

/** Sidebar unread (bold) per channel, read before anything is opened. */
export async function unreadMap(
  page: Page,
  channels: readonly string[],
): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  for (const channel of channels) {
    const weight = await page
      .getByTestId(`channel-${channel}`)
      .evaluate((node) => getComputedStyle(node).fontWeight);
    result[channel] = weight === "700";
  }
  return result;
}

/**
 * With the relay's head window held (mock `channelHeadDelayMs`), open each
 * channel: did it paint its saved head before the relay answered, and did
 * the relay's window then replace that head (no stale head left as current)?
 */
export async function bootHydration(
  page: Page,
  channels: readonly string[],
): Promise<Record<string, boolean>> {
  const painted: Record<string, boolean> = {};
  for (const channel of channels) {
    await openChannel(page, channel);
    const marker = page.getByText(headMarker(channel));
    painted[channel] = await marker
      // Well inside the 5 s relay hold: only a saved head paints this soon.
      .waitFor({ state: "visible", timeout: 3_500 })
      .then(() => true)
      .catch(() => false);
    // The relay never had this row in this launch: once its window lands the
    // saved row must be gone, and real rows must be on screen.
    await expect(marker).toHaveCount(0, { timeout: 15_000 });
  }
  return painted;
}
