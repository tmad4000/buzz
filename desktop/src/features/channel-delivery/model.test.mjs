import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
} from "nostr-tools/pure";

// Production trust anchors are fixed, so the real module is loaded with
// disposable keys substituted for exactly those two constants.
const jacobKey = generateSecretKey();
const bridgeKey = generateSecretKey();
const jacob = getPublicKey(jacobKey);
const bridge = getPublicKey(bridgeKey);
const real = await import("./model.ts");
const copy = new URL(`./.model-test-${process.pid}.ts`, import.meta.url);
fs.writeFileSync(
  copy,
  fs
    .readFileSync(new URL("./model.ts", import.meta.url), "utf8")
    .replace(real.JACOB_PUBKEY, jacob)
    .replace(real.BRIDGE_PUBKEY, bridge)
    .replace(
      "7c262db53c5c035d74eca55cc1b40bdda24a5aaba1692723a8abe1733e5c261a",
      "ead4d95f13cbd009b64b057f29a9afc6d78af08c1da28a813e7af699c8c3a1cb",
    ),
);
let m;
try {
  m = await import(copy.href);
} finally {
  fs.unlinkSync(copy);
}
const CHANNEL = "00000000-0000-4000-8000-000000000001";
const OTHER = "4ac4f8a9-83e0-4418-beb2-00a88f691c3d";
const NOW = 1_800_000_000;
const sign = (key, kind, created_at, tags, content) =>
  finalizeEvent({ kind, created_at, tags, content }, key);
const state = (at = NOW, over = {}, key = bridgeKey) =>
  sign(
    key,
    30078,
    at,
    [["d", m.STATE_D_TAG]],
    JSON.stringify({
      v: 1,
      at,
      channels: [
        {
          key: m.channelKey(CHANNEL),
          mode: "steer",
          changeable: true,
          request: null,
          ...over,
        },
      ],
    }),
  );
const ask = (mode, at = NOW, key = jacobKey, channel = CHANNEL) => {
  const t = m.deliveryRequestTemplate(channel, mode, at);
  return sign(key, t.kind, t.createdAt, t.tags, t.content);
};
const view = (states, requests, now = NOW, readAt = now) =>
  m.deliveryView(
    m.selectDeliveryState(states, now),
    m.selectDeliveryRequest(requests, CHANNEL, now),
    CHANNEL,
    now,
    readAt,
  );

test("only the bridge's signed state confirms a mode", () => {
  assert.equal(view([], []).kind, "unknown");
  assert.equal(view([], [ask("queue")]).kind, "unknown");
  assert.equal(view([state(NOW, {}, jacobKey)], []).kind, "unknown");
  assert.equal(view([{ ...state(), content: "{}" }], []).kind, "unknown");
  assert.deepEqual(view([state()], []).mode, "steer");
  assert.equal(view([state()], []).kind, "confirmed");
});
test("a newest authentic malformed state is unknown, forged future noise is ignored", () => {
  const broken = sign(bridgeKey, 30078, NOW, [["d", m.STATE_D_TAG]], "{}");
  assert.equal(view([state(NOW - 5), broken], []).kind, "unknown");
  assert.equal(
    view([state(), state(NOW + 30, {}, jacobKey)], []).kind,
    "confirmed",
  );
  assert.equal(view([state(NOW + 500)], []).kind, "unknown");
});
test("a request stays pending with the old mode until that exact request is answered", () => {
  const r = ask("queue", NOW - 10);
  const pending = view([state()], [r]);
  assert.deepEqual(
    [pending.kind, pending.mode, pending.requested],
    ["pending", "steer", "queue"],
  );
  const other = {
    request: { id: "f".repeat(64), at: NOW - 60, outcome: "applied" },
  };
  assert.equal(view([state(NOW, other)], [r]).kind, "pending");
  const done = view(
    [
      state(NOW, {
        mode: "queue",
        request: { id: r.id, at: r.created_at, outcome: "applied" },
      }),
    ],
    [r],
  );
  assert.deepEqual([done.kind, done.mode], ["confirmed", "queue"]);
  const no = view(
    [
      state(NOW, {
        request: { id: r.id, at: r.created_at, outcome: "rejected" },
      }),
    ],
    [r],
  );
  assert.deepEqual(
    [no.kind, no.mode, no.requested],
    ["rejected", "steer", "queue"],
  );
});
test("a later command line change shows the bridge's mode, not the old request", () => {
  const r = ask("queue", NOW - 100);
  const v = view(
    [
      state(NOW, {
        mode: "steer",
        request: { id: r.id, at: r.created_at, outcome: "applied" },
      }),
    ],
    [r],
  );
  assert.deepEqual([v.kind, v.mode], ["confirmed", "steer"]);
});
test("slow or silent bridge becomes unconfirmed or stale, never confirmed", () => {
  assert.equal(view([state()], [ask("queue", NOW - 301)]).kind, "unconfirmed");
  assert.equal(view([state(NOW - 1201)], []).kind, "stale");
  assert.equal(
    view([state(NOW - 1201)], [ask("queue", NOW - 10)]).kind,
    "unconfirmed",
  );
});
test("requests are bound to Jacob, the channel and the exact grammar", () => {
  for (const bad of [
    ask("queue", NOW, bridgeKey),
    ask("queue", NOW, jacobKey, OTHER),
    ask("later"),
    { ...ask("queue"), created_at: NOW + 1 },
    sign(
      jacobKey,
      30078,
      NOW,
      [
        ["d", m.requestDTag(CHANNEL)],
        ["p", jacob],
      ],
      '{"v":1,"mode":"queue"}',
    ),
  ])
    assert.equal(m.selectDeliveryRequest([bad], CHANNEL, NOW), null);
  const newest = m.selectDeliveryRequest(
    [ask("queue", NOW - 1), ask("steer", NOW)],
    CHANNEL,
    NOW,
  );
  assert.equal(newest.mode, "steer");
});
test("wire never carries the channel id, and unlisted channels are hidden", () => {
  assert(!JSON.stringify(ask("queue")).includes(CHANNEL));
  assert(!JSON.stringify(state()).includes(CHANNEL));
  assert.equal(
    m.deliveryView(m.selectDeliveryState([state()], NOW), null, OTHER, NOW, NOW)
      .kind,
    "hidden",
  );
});
test("duplicate rows and extra fields invalidate the document", () => {
  const row = {
    key: m.channelKey(CHANNEL),
    mode: "steer",
    changeable: true,
    request: null,
  };
  for (const channels of [
    [row, row],
    [{ ...row, x: 1 }],
    [{ ...row, mode: "later" }],
    Array(65).fill(row),
  ])
    assert.equal(
      m.selectDeliveryState(
        [
          sign(
            bridgeKey,
            30078,
            NOW,
            [["d", m.STATE_D_TAG]],
            JSON.stringify({ v: 1, at: NOW, channels }),
          ),
        ],
        NOW,
      ),
      null,
    );
});
test("cross-language coordinate vector", () => {
  assert.equal(
    real.channelKey(CHANNEL),
    fs
      .readFileSync(new URL("./channel-key.vector", import.meta.url), "utf8")
      .trim(),
  );
});
test("without bridge state other channels show no control", () => {
  assert.equal(m.deliveryView(null, null, OTHER, NOW, NOW).kind, "hidden");
  assert.equal(m.deliveryView(null, null, CHANNEL, NOW, NOW).kind, "unknown");
});
test("a failed refresh does not keep showing an old reading as confirmed", () => {
  assert.equal(view([state()], [], NOW + 100, NOW).kind, "confirmed");
  assert.equal(view([state()], [], NOW + 121, NOW).kind, "stale");
});
