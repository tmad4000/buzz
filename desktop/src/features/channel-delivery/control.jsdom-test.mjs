import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";

const jacobKey = generateSecretKey();
const bridgeKey = generateSecretKey();
const JACOB =
  "3eb6491e9fecd5e2c0221f76b79685a1478b591bf90ea155f5352ebe12672e1f";
const BRIDGE =
  "38ba46f41d56ff5c71cfbfb856d00b209e6216a218260d2a30c4f1b712bdd1cb";
const jacob = getPublicKey(jacobKey);
const bridge = getPublicKey(bridgeKey);
const ORIGIN = "https://relay.example.test";
const P2 = "00000000-0000-4000-8000-000000000001";
const OTHER = "4ac4f8a9-83e0-4418-beb2-00a88f691c3d";
const rig = {};
globalThis.__delivery = rig;
const mocks = {
  "@/shared/api/relayClient":
    "export const relayClient={fetchEvents:(f)=>globalThis.__delivery.fetch(f),publishEvent:(e,a,b,c)=>globalThis.__delivery.publish(e,c)};",
  "@/shared/api/tauri":
    "export const signRelayEvent=(t)=>globalThis.__delivery.sign(t);",
  "@/shared/lib/mediaUrl":
    "export const getCachedRelayOrigin=()=>globalThis.__delivery.origin;",
  "@/shared/lib/useRelayOrigin":
    "export const useRelayOrigin=()=>globalThis.__delivery.origin;",
  "@/shared/lib/useDocumentVisible":
    "export const useFocusedRefetchInterval=()=>false;export const useDocumentVisible=()=>true;",
  "@/shared/lib/useNow":
    "export const useNow=()=>Date.now()+(globalThis.__delivery.later??0);",
  sonner:
    "export const toast={error:(m)=>globalThis.__delivery.toasts.push(m)};",
};
registerHooks({
  resolve: (s, c, n) =>
    mocks[s]
      ? { shortCircuit: true, url: `delivery-mock:${encodeURIComponent(s)}` }
      : n(s, c),
  load(u, c, n) {
    if (u.startsWith("delivery-mock:"))
      return {
        shortCircuit: true,
        format: "module",
        source: mocks[decodeURIComponent(u.slice(14))],
      };
    const r = n(u, c);
    // Fixed trust anchors: replace only those two constants with test keys.
    return u.endsWith("/channel-delivery/model.ts")
      ? {
          ...r,
          source: Buffer.from(r.source)
            .toString()
            .replace(JACOB, jacob)
            .replace(BRIDGE, bridge)
            .replace(
              "18256b0693cc0e2e6e556775fb47f4bf475d7fa898b85504f476218e57daf040",
              "2d084736b748e9e0842fc83e1f302a60a4535e44d24e05165504d77be82752c9",
            )
            .replace(
              "7c262db53c5c035d74eca55cc1b40bdda24a5aaba1692723a8abe1733e5c261a",
              "ead4d95f13cbd009b64b057f29a9afc6d78af08c1da28a813e7af699c8c3a1cb",
            ),
        }
      : r;
  },
});
globalThis.PointerEvent ??= window.MouseEvent;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.Element.prototype.scrollIntoView ??= () => {};
window.Element.prototype.hasPointerCapture ??= () => false;
const m = await import("./model.ts");
const { ChannelDeliveryControl } = await import("./ChannelDeliveryControl.tsx");
const now = () => Math.floor(Date.now() / 1000);
const stateEvent = (over = {}, at = now(), channel = P2) =>
  finalizeEvent(
    {
      kind: 30078,
      created_at: at,
      tags: [["d", m.STATE_D_TAG]],
      content: JSON.stringify({
        v: 1,
        at,
        channels: [
          {
            key: m.channelKey(channel),
            mode: "steer",
            changeable: true,
            request: null,
            ...over,
          },
        ],
      }),
    },
    bridgeKey,
  );
let root;
let client;
function setup() {
  Object.assign(rig, {
    origin: ORIGIN,
    later: 0,
    states: [stateEvent()],
    requests: [],
    filters: [],
    published: [],
    toasts: [],
    fetch: async (f) => {
      rig.filters.push(f);
      return f.authors[0] === bridge ? rig.states : rig.requests;
    },
    sign: async (t) =>
      finalizeEvent(
        {
          kind: t.kind,
          created_at: t.createdAt,
          tags: t.tags,
          content: t.content,
        },
        jacobKey,
      ),
    publish: async (e, current) => {
      if (!current()) throw new Error("stale");
      rig.published.push(e);
      rig.requests = [e];
    },
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));
async function render(channelId = P2, pubkey = jacob) {
  await act(async () =>
    root.render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(ChannelDeliveryControl, {
          channelId,
          currentPubkey: pubkey,
          key: channelId,
        }),
      ),
    ),
  );
  await settle();
}
const button = () =>
  document.querySelector('[data-testid="channel-delivery-control"]');
const items = () => [...document.querySelectorAll('[role="menuitemradio"]')];
async function open() {
  await act(async () => {
    button().focus();
    button().dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle();
}
async function choose(text) {
  const item = items().find((i) => i.textContent.startsWith(text));
  await act(async () => {
    item.dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
  await settle();
}
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  document.body.innerHTML = "";
});

test("shows the confirmed mode and marks only it as checked", async () => {
  setup();
  await render();
  assert.equal(button().textContent, "Steer now");
  assert.equal(button().dataset.deliveryState, "confirmed");
  await open();
  assert.deepEqual(
    items().map((i) => i.getAttribute("aria-checked")),
    ["true", "false"],
  );
  assert.match(document.body.textContent, /Confirmed by Paseo/);
});
test("choosing Queue signs one exact request and stays Steer now until Paseo confirms", async () => {
  setup();
  await render();
  await open();
  await choose("Queue");
  assert.equal(rig.published.length, 1);
  const e = rig.published[0];
  assert.deepEqual(e.tags, [["d", m.requestDTag(P2)]]);
  assert.equal(e.content, '{"v":1,"mode":"queue"}');
  assert.equal(button().dataset.deliveryState, "pending");
  assert.match(button().textContent, /^Steer now→ Queue…$/);
  rig.states = [
    stateEvent(
      {
        mode: "queue",
        request: { id: e.id, at: e.created_at, outcome: "applied" },
      },
      now() + 1,
    ),
  ];
  await act(() => client.invalidateQueries());
  await settle();
  assert.equal(button().textContent, "Queue");
  assert.equal(button().dataset.deliveryState, "confirmed");
  assert.equal(rig.published.length, 1);
});
test("choosing the current mode sends nothing", async () => {
  setup();
  await render();
  await open();
  await choose("Steer now");
  assert.equal(rig.published.length, 0);
});
test("a quick change back is strictly newer", async () => {
  setup();
  await render();
  await open();
  await choose("Queue");
  await open();
  await choose("Steer now");
  assert.equal(rig.published.length, 2);
  assert(rig.published[1].created_at > rig.published[0].created_at);
});
test("an unchangeable channel cannot send", async () => {
  setup();
  rig.states = [stateEvent({ mode: "queue", changeable: false })];
  await render();
  await open();
  await choose("Steer now");
  assert.equal(rig.published.length, 0);
  assert.match(document.body.textContent, /only supports Queue/);
});
test("a failed send says so and keeps the confirmed mode", async () => {
  setup();
  rig.publish = async () => {
    throw new Error("The delivery change was not sent.");
  };
  await render();
  await open();
  await choose("Queue");
  assert.deepEqual(rig.toasts, ["The delivery change was not sent."]);
  assert.equal(button().textContent, "Steer now");
  assert.equal(button().dataset.deliveryState, "confirmed");
});
test("an identity or relay change while signing sends nothing", async () => {
  for (const change of ["identity", "relay"]) {
    setup();
    const sign = rig.sign;
    rig.sign = async (t) => {
      if (change === "relay") rig.origin = "https://elsewhere.example";
      const e = await sign(t);
      return change === "identity" ? { ...e, pubkey: "f".repeat(64) } : e;
    };
    await render();
    await open();
    await choose("Queue");
    assert.equal(rig.published.length, 0, change);
    assert.equal(rig.toasts.length, 1);
    if (change === "identity") {
      await act(async () => root.unmount());
      client.clear();
      document.body.innerHTML = "";
    }
  }
});
test("other identities and relays neither query nor show a control", async () => {
  setup();
  await render(P2, "f".repeat(64));
  assert.equal(button(), null);
  rig.origin = "https://elsewhere.example";
  await render(P2, jacob);
  assert.equal(button(), null);
  assert.equal(rig.filters.length, 0);
});
test("no state: P2 is unknown and fixed, other channels show nothing", async () => {
  setup();
  rig.states = [];
  await render();
  assert.equal(button().textContent, "Delivery unknown");
  await open();
  await choose("Queue");
  assert.equal(rig.published.length, 0);
  await render(OTHER);
  assert.equal(button(), null);
});
test("switching channel never shows the previous channel's mode", async () => {
  setup();
  await render();
  assert.equal(button().textContent, "Steer now");
  rig.states = [stateEvent({ mode: "queue" }, now() + 1, OTHER)];
  await render(OTHER);
  assert.equal(button().textContent, "Queue");
});
test("a reading that cannot be refreshed stops being confirmed", async () => {
  setup();
  await render();
  rig.fetch = async () => {
    throw new Error("offline");
  };
  rig.later = 121_000;
  await act(() => client.invalidateQueries());
  await settle();
  await render();
  assert.equal(button().dataset.deliveryState, "stale");
});
