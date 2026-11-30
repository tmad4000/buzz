import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
registerHooks({
  resolve(s, c, n) {
    if (s === "@/shared/api/relayClient")
      return { shortCircuit: true, url: "pin-fixture:relay" };
    if (s === "@/shared/api/tauri")
      return { shortCircuit: true, url: "pin-fixture:tauri" };
    return n(s, c);
  },
  load(u, c, n) {
    if (u === "pin-fixture:relay")
      return {
        shortCircuit: true,
        format: "module",
        source: "export const relayClient=globalThis.pinRelay;",
      };
    if (u === "pin-fixture:tauri")
      return {
        shortCircuit: true,
        format: "module",
        source:
          'export async function signRelayEvent(e){return {...e,id:"signed",pubkey:"alice",created_at:e.createdAt??100};}',
      };
    return n(u, c);
  },
});
test("shipping pinned bar hydrates an old pin, displays edit, opens source and unpins", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const target = "a".repeat(64);
  let receive;
  let opened;
  let published;
  const pin = {
    id: "1",
    kind: 40004,
    content: "pin",
    created_at: 1,
    pubkey: "alice",
    tags: [
      ["h", "channel"],
      ["e", target],
    ],
  };
  globalThis.pinRelay = {
    subscribeLive: async (_f, cb) => {
      receive = cb;
      return () => {};
    },
    fetchEvents: async (f) =>
      f.kinds[0] === 40004
        ? [pin]
        : f.kinds[0] === 9
          ? [
              {
                id: target,
                pubkey: "alice",
                content: "Now working on: old",
                tags: [["h", "channel"]],
              },
            ]
          : f.kinds[0] === 40003
            ? [
                {
                  id: "edit",
                  pubkey: "alice",
                  created_at: 2,
                  content: "Now working on: current",
                  tags: [["e", target]],
                },
              ]
            : [],
    publishEvent: async (e) => {
      published = e;
      receive({ ...e, id: "2", created_at: 100 });
    },
  };
  const { PinnedBar } = await import("./PinnedBar.tsx");
  const root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(
      React.createElement(PinnedBar, {
        channel: "channel",
        pubkey: "alice",
        onOpen: (id) => (opened = id),
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.match(document.body.textContent, /Now working on: current/);
  const buttons = document.querySelectorAll("button");
  await act(async () => buttons[0].click());
  assert.equal(opened, target);
  await act(async () => {
    buttons[1].click();
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.equal(published.content, "unpin");
  assert.equal(document.querySelector("aside"), null);
  await act(async () => root.unmount());
  dom.window.close();
});
test("newest pin first with a count; expands, marks other people's pins, hides deleted, opens threads", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
  });
  const ids = ["a", "b", "c", "d"].map((c) => c.repeat(64));
  const tags = (id) => [
    ["h", "two"],
    ["e", id],
  ];
  const pin = (n, pubkey, created_at, content = "pin") => ({
    id: `pin-${n}-${pubkey}`,
    kind: 40004,
    content,
    created_at,
    pubkey,
    tags: tags(ids[n]),
  });
  const message = (n, content, extra = []) => ({
    id: ids[n],
    kind: 9,
    pubkey: "carol",
    content,
    created_at: 1,
    tags: [["h", "two"], ...extra],
  });
  const opened = [];
  const subscriptions = [];
  let deleted = [{ kind: 9005, pubkey: "mod", tags: tags(ids[3]) }];
  let fetches = 0;
  Object.assign(globalThis.pinRelay, {
    subscribeLive: async (filter, cb) => {
      const entry = { filter, cb };
      subscriptions.push(entry);
      return () => subscriptions.splice(subscriptions.indexOf(entry), 1);
    },
    fetchEvents: async (f) => {
      if (f.kinds[0] === 40004)
        return [
          pin(0, "alice", 1),
          pin(1, "bob", 2),
          pin(2, "alice", 3),
          pin(3, "alice", 4),
          {
            ...pin(0, "alice", 9),
            id: "page",
            content: '{"type":"buzz.page"}',
          },
        ];
      if (f.kinds[0] === 9) {
        fetches += 1;
        return [
          message(0, "first"),
          message(1, "theirs"),
          message(2, "reply\nline", [["e", ids[0], "", "reply"]]),
          message(3, "deleted"),
        ];
      }
      return f.kinds[0] === 5 ? deleted : [];
    },
  });
  const { PinnedBar } = await import("./PinnedBar.tsx");
  const root = createRoot(document.getElementById("root"));
  const settle = (ms = 30) => act(() => new Promise((r) => setTimeout(r, ms)));
  await act(async () =>
    root.render(
      React.createElement(PinnedBar, {
        channel: "two",
        pubkey: "alice",
        onOpen: (id, thread) => opened.push([id, thread]),
      }),
    ),
  );
  await settle();
  assert.match(document.body.textContent, /^reply line3 pins$/);
  const count = document.querySelector("[aria-expanded]");
  await act(async () => count.click());
  const rows = [...document.querySelectorAll("li")];
  assert.deepEqual(
    rows.map((row) => row.querySelector("span").textContent),
    ["reply line", "theirs", "first"],
  );
  assert.match(rows[0].textContent, /in thread/);
  assert.deepEqual(
    rows.map((row) => Boolean(row.querySelector('[aria-label="Unpin"]'))),
    [true, false, true],
  );
  await act(async () => rows[0].querySelector("button").click());
  assert.deepEqual(opened, [[ids[2], ids[0]]]);
  assert.equal(document.querySelector("li"), null);
  await act(async () => count.click());
  await act(async () =>
    count.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  assert.equal(document.querySelector("li"), null);
  // A live deletion refreshes without waiting for the periodic read.
  const before = fetches;
  deleted = [...deleted, { kind: 9005, pubkey: "mod", tags: tags(ids[2]) }];
  const aux = subscriptions.find((s) => s.filter.kinds.includes(9005));
  await act(async () => aux.cb(deleted.at(-1)));
  await settle(200);
  assert.equal(fetches, before + 1);
  assert.match(document.body.textContent, /^theirs2 pins$/);
  await act(async () => root.unmount());
  assert.equal(subscriptions.length, 0);
  dom.window.close();
});
test("retries a failed start, then receives live pins", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
  });
  let offline = true;
  let receive;
  const target = "a".repeat(64);
  Object.assign(globalThis.pinRelay, {
    subscribeLive: async (filter, cb) => {
      if (offline) throw new Error("offline");
      if (filter.kinds.includes(40004)) receive = cb;
      return () => {};
    },
    fetchEvents: async (f) => {
      if (f.kinds[0] === 40004 && offline) throw new Error("offline");
      return f.kinds[0] === 9
        ? [{ id: target, pubkey: "a", content: "late", tags: [["h", "three"]] }]
        : [];
    },
  });
  const { PinnedBar } = await import("./PinnedBar.tsx");
  const root = createRoot(document.getElementById("root"));
  const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
  await act(async () =>
    root.render(
      React.createElement(PinnedBar, {
        channel: "three",
        pubkey: "alice",
        onOpen() {},
      }),
    ),
  );
  await settle();
  assert.match(document.body.textContent, /could not be refreshed/);
  offline = false;
  t.mock.timers.tick(60_000);
  await settle();
  assert.equal(document.querySelector("aside"), null);
  await act(async () =>
    receive({
      id: "1",
      kind: 40004,
      content: "pin",
      created_at: 1,
      pubkey: "bob",
      tags: [
        ["h", "three"],
        ["e", target],
      ],
    }),
  );
  await settle();
  assert.match(document.body.textContent, /^late$/);
  await act(async () => root.unmount());
  dom.window.close();
  delete globalThis.pinRelay;
});
