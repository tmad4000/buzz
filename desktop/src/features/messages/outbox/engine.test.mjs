import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_DEADLINES } from "./deadline.ts";
import { outboxSendStatus } from "./sendStatus.ts";
import { OutboxEngine, retryDelay, conversationKey } from "./engine.ts";
const record = (id = "first", sequence = 1, changes = {}) => ({
  id,
  sequence,
  revision: 0,
  intendedAt: 10,
  message: {
    channelId: "channel",
    parentEventId: null,
    rootEventId: null,
    content: "Text survives",
    mentionPubkeys: [],
    tags: [],
    relayUrl: "https://relay.example",
    signerPubkey: "owner",
    ...changes,
  },
  attachments: [
    { bytes: new Blob(["image bytes"]), name: "photo.png", spoilered: false },
  ],
  state: "waiting",
  attempts: 0,
  nextAttemptAt: 0,
});
function fixture(rows = [record()]) {
  let saved = structuredClone(rows),
    now = 100,
    signatures = 0;
  const calls = [];
  const storage = {
    all: async () =>
      structuredClone(saved).sort((a, b) => a.sequence - b.sequence),
    put: async (row) => {
      saved = saved.map((r) =>
        r.id === row.id
          ? structuredClone({ ...row, revision: row.revision + 1 })
          : r,
      );
    },
    add: async (row) => {
      saved.push(structuredClone(row));
      return row;
    },
    remove: async (id) => {
      saved = saved.filter((r) => r.id !== id);
    },
  };
  const transport = {
    find: async () => null,
    authorize: async () => {},
    prepareAgents: async () => {},
    wake: async () => {},
    owns: async () => true,
    upload: async (row, index, progress) => {
      calls.push(["upload", row.id, index]);
      assert.equal(await row.attachments[index].bytes.text(), "image bytes");
      progress(0.5);
      return {
        url: "https://relay.example/media/image",
        sha256: "hash",
        type: "image/png",
        size: 11,
        uploaded: 1,
      };
    },
    prepare: async (row) => ({
      id: `signed-${++signatures}`,
      sig: `sig-${signatures}`,
      pubkey: "owner",
      kind: 9,
      content: row.message.content,
      tags: [["h", row.message.channelId]],
      created_at: Math.floor(now / 1000),
    }),
    publish: async (row) => {
      calls.push(["publish", row.id, row.signedEvent.id]);
      const durable = (await storage.all()).find((r) => r.id === row.id);
      assert.deepEqual(
        durable.signedEvent,
        row.signedEvent,
        "commit signed bytes before publication",
      );
      assert.equal(durable.deliveryUncertain, true);
    },
    accepted: (row) => calls.push(["accepted", row.id]),
  };
  return {
    storage,
    transport,
    calls,
    get signatures() {
      return signatures;
    },
    advance: (ms = 10_000) => {
      now += ms;
    },
    build: (deadlines) =>
      new OutboxEngine(
        storage,
        transport,
        async () => {},
        (id, value) => calls.push(["progress", id, value]),
        () => now,
        deadlines,
      ),
  };
}
test("upload checkpoints and signed bytes precede publication", async () => {
  const s = fixture();
  await s.build().drain();
  assert.equal(s.signatures, 1);
  assert.deepEqual(await s.storage.all(), []);
  assert.ok(
    s.calls.some(([kind, , value]) => kind === "progress" && value === 0.5),
  );
});
test("offline-online preserves FIFO, persisted backoff, attachments and event id", async () => {
  const s = fixture([record(), record("second", 2)]),
    publish = s.transport.publish;
  s.transport.publish = async () => {
    throw new Error("network disconnected");
  };
  await s.build().drain();
  const rows = await s.storage.all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].message.content, "Text survives");
  assert.equal(rows[0].state, "waiting");
  assert.ok(rows[0].nextAttemptAt > 100);
  await s.build().drain();
  assert.equal(s.signatures, 1);
  s.advance();
  s.transport.publish = publish;
  await s.build().drain();
  assert.equal(s.signatures, 2);
  assert.deepEqual(await s.storage.all(), []);
  assert.deepEqual(
    s.calls.filter(([kind]) => kind === "accepted").map(([, id]) => id),
    ["first", "second"],
  );
  assert.equal(s.calls.filter(([kind]) => kind === "upload").length, 2);
});
test("lost acknowledgement retries exact signed bytes after restart without duplication", async () => {
  const s = fixture(),
    server = new Map();
  let first = true;
  s.transport.publish = async (row) => {
    server.set(row.signedEvent.id, structuredClone(row.signedEvent));
    if (first) {
      first = false;
      throw new Error("socket died after acceptance");
    }
  };
  await s.build().drain();
  const signed = (await s.storage.all())[0].signedEvent;
  s.advance();
  await s.build().drain();
  assert.equal(s.signatures, 1);
  assert.equal(server.size, 1);
  assert.deepEqual(server.get(signed.id), signed);
  assert.deepEqual(await s.storage.all(), []);
});
test("restart resumes the missing upload and keeps raw bytes", async () => {
  const row = record();
  row.attachments.push(structuredClone(row.attachments[0]));
  const s = fixture([row]),
    upload = s.transport.upload;
  let fail = true;
  s.transport.upload = async (row, index, progress) => {
    if (index === 1 && fail) {
      fail = false;
      throw new Error("offline during upload");
    }
    return upload(row, index, progress);
  };
  await s.build().drain();
  const saved = (await s.storage.all())[0];
  assert.ok(saved.attachments[0].descriptor);
  assert.equal(saved.attachments[1].descriptor, undefined);
  assert.equal(await saved.attachments[1].bytes.text(), "image bytes");
  assert.equal(s.signatures, 0);
  s.advance();
  await s.build().drain();
  assert.equal(s.signatures, 1);
  assert.equal(s.calls.filter(([kind]) => kind === "upload").length, 2);
});
test("rejected head lets later rows in its conversation and others progress", async () => {
  const first = record();
  first.state = "failed";
  const s = fixture([
    first,
    record("second", 2),
    record("other", 3, { rootEventId: "thread" }),
  ]);
  await s.build().drain();
  assert.deepEqual(
    s.calls
      .filter(([kind]) => kind === "accepted")
      .map(([, id]) => id)
      .sort(),
    ["other", "second"],
  );
  assert.deepEqual(
    (await s.storage.all()).map((row) => row.id),
    ["first"],
  );
});
test("editing head still holds its conversation in order", async () => {
  const first = record();
  first.state = "editing";
  const s = fixture([first, record("second", 2)]);
  await s.build().drain();
  assert.equal((await s.storage.all()).length, 2);
});
test("community switch during upload prevents signing or publication", async () => {
  const s = fixture(),
    upload = s.transport.upload;
  let owns = true;
  s.transport.owns = async () => owns;
  s.transport.upload = async (...args) => {
    const result = await upload(...args);
    owns = false;
    return result;
  };
  await s.build().drain();
  assert.equal(s.signatures, 0);
  assert.equal((await s.storage.all()).length, 1);
  owns = true;
  s.advance();
  await s.build().drain();
  assert.equal(s.signatures, 1);
});
test("signed journal write failure never publishes uncommitted bytes", async () => {
  const s = fixture(),
    put = s.storage.put;
  s.storage.put = async (row) => {
    if (row.signedEvent) throw new Error("disk full");
    await put(row);
  };
  await assert.rejects(s.build().drain(), /disk full/);
  assert.equal(s.calls.filter(([kind]) => kind === "publish").length, 0);
  assert.equal((await s.storage.all())[0].signedEvent, undefined);
});
test("failed deletion after acceptance resumes cleanup without republishing", async () => {
  const s = fixture(),
    remove = s.storage.remove;
  s.storage.remove = async () => {
    throw new Error("disk unavailable");
  };
  await s.build().drain();
  assert.equal((await s.storage.all()).length, 1);
  s.storage.remove = remove;
  s.advance();
  await s.build().drain();
  assert.equal(s.signatures, 1);
  assert.equal(s.calls.filter(([kind]) => kind === "publish").length, 1);
});
test("UI projection failure cannot resurrect a deleted accepted message", async () => {
  const s = fixture();
  s.transport.accepted = () => {
    throw new Error("projection failed");
  };
  await s.build().drain();
  assert.deepEqual(await s.storage.all(), []);
});
test("conversation ordering is scoped by relay, owner, channel and thread", () => {
  for (const change of [
    { relayUrl: "https://other" },
    { signerPubkey: "other" },
    { channelId: "other" },
    { rootEventId: "thread" },
  ])
    assert.notEqual(
      conversationKey(record()),
      conversationKey(record("other", 2, change)),
    );
});
test("backoff grows with jitter and caps at five minutes", () => {
  assert.equal(
    retryDelay(1, () => 0.5),
    1000,
  );
  assert.equal(
    retryDelay(2, () => 0.5),
    2000,
  );
  assert.equal(
    retryDelay(50, () => 0.5),
    300000,
  );
  assert.equal(
    retryDelay(1, () => 0),
    800,
  );
});

test("expired signature is replaced only after a successful absence lookup", async () => {
  const s = fixture();
  const server = [];
  let online = false;
  s.transport.find = async () => null;
  s.transport.publish = async (row) => {
    server.push(structuredClone(row));
    if (!online) throw new Error("offline");
  };
  await s.build().drain();
  const old = (await s.storage.all())[0];
  s.advance(901_000);
  online = true;
  await s.build().drain();
  assert.equal(s.signatures, 2);
  assert.equal(server[0].id, server[1].id);
  assert.equal(server[0].message.content, server[1].message.content);
  assert.equal(server[0].message.channelId, server[1].message.channelId);
  assert.equal(server[0].intendedAt, server[1].intendedAt);
  assert.notEqual(server[0].signedEvent.id, server[1].signedEvent.id);
  assert.ok(server[1].signedEventIds.includes(old.signedEvent.id));
});

test("accepted expired version is found without re-signing or republishing", async () => {
  const s = fixture();
  let accepted;
  s.transport.publish = async (row) => {
    accepted = structuredClone(row.signedEvent);
    throw new Error("lost ack");
  };
  await s.build().drain();
  s.advance(901_000);
  s.transport.find = async () => ({ event: accepted });
  await s.build().drain();
  assert.equal(s.signatures, 1);
  assert.deepEqual(await s.storage.all(), []);
});

test("lookup error never authorizes re-signing an expired ambiguous attempt", async () => {
  const s = fixture();
  s.transport.publish = async () => {
    throw new Error("lost ack");
  };
  await s.build().drain();
  const old = (await s.storage.all())[0].signedEvent;
  s.advance(901_000);
  s.transport.find = async () => {
    throw new Error("lookup unavailable");
  };
  await s.build().drain();
  assert.equal(s.signatures, 1);
  assert.deepEqual((await s.storage.all())[0].signedEvent, old);
});

test("deletion receipt retires an accepted message without reintroducing it", async () => {
  const s = fixture();
  s.transport.publish = async () => {
    throw new Error("lost ack");
  };
  await s.build().drain();
  s.advance(901_000);
  s.transport.find = async () => ({ deleted: true });
  await s.build().drain();
  assert.equal(s.signatures, 1);
  assert.deepEqual(await s.storage.all(), []);
});

test("durable agent wake survives restart and never repeats message publication", async () => {
  const row = record();
  row.wakes = [{ pubkey: "agent", replayFloorUnix: 5 }];
  const s = fixture([row]);
  let failed = true;
  s.transport.wake = async () => {
    if (failed) {
      failed = false;
      throw new Error("agent start offline");
    }
  };
  await s.build().drain();
  const saved = (await s.storage.all())[0];
  assert.equal(saved.accepted, true);
  assert.equal(saved.wakes.length, 1);
  s.advance();
  await s.build().drain();
  assert.deepEqual(await s.storage.all(), []);
  assert.equal(s.calls.filter(([kind]) => kind === "publish").length, 1);
});

test("fresh authorization after upload blocks revoked recipients before publication", async () => {
  const s = fixture();
  s.transport.authorize = async () => {
    throw new Error("not authorized");
  };
  await s.build().drain();
  assert.equal(s.calls.filter(([kind]) => kind === "publish").length, 0);
  assert.equal((await s.storage.all())[0].state, "failed");
});

test("queued deletion behind an active upload is reread before delivery", async () => {
  const s = fixture([record(), record("second", 2)]),
    upload = s.transport.upload;
  let started, release;
  const begun = new Promise((resolve) => (started = resolve)),
    hold = new Promise((resolve) => (release = resolve));
  s.transport.upload = async (...args) => {
    started();
    await hold;
    return upload(...args);
  };
  const draining = s.build().drain();
  await begun;
  await s.storage.remove("second");
  release();
  await draining;
  assert.deepEqual(
    s.calls.filter(([kind]) => kind === "accepted").map(([, id]) => id),
    ["first"],
  );
});

test("worker lock remains held until every started lane settles after storage failure", async () => {
  const s = fixture([record(), record("other", 2, { rootEventId: "other" })]);
  let started, release;
  const begun = new Promise((resolve) => (started = resolve)),
    hold = new Promise((resolve) => (release = resolve));
  const put = s.storage.put,
    upload = s.transport.upload;
  s.transport.upload = async (...args) => {
    if (args[0].id === "other") {
      started();
      await hold;
    }
    return upload(...args);
  };
  s.storage.put = async (row) => {
    if (row.id === "first" && row.signedEvent) throw new Error("disk full");
    await put(row);
  };
  let settled = false;
  const draining = s
    .build()
    .drain()
    .then(
      () => {
        settled = true;
      },
      (error) => {
        settled = true;
        throw error;
      },
    );
  await begun;
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(settled, false);
  release();
  await assert.rejects(draining, /disk full/);
  assert.equal(settled, true);
});

const ROOT_ERROR =
  "relay returned 400 Bad Request: invalid: root tag does not match thread ancestry";
// Shape read on the M5: an attempted head refused 13 times, an untried row behind it.
const storedReplies = () =>
  [13, 0].map((attempts, index) => ({
    ...record(`reply-${index + 1}`, 8 + index, {
      parentEventId: "nested-parent",
      rootEventId: "panel-head",
      content: `reply ${index + 1}`,
    }),
    attachments: [],
    attempts,
    ...(attempts
      ? {
          error: ROOT_ERROR,
          agentsPrepared: true,
          deliveryUncertain: true,
          signedEventIds: ["old-a", "old-b"],
          signedEvent: { id: "old-b", created_at: -2_000 },
        }
      : {}),
  }));

test("stored replies refused for their root are re-derived and delivered once, in order", async () => {
  const s = fixture(storedReplies());
  const stored = new Map();
  const lookups = [];
  const prepare = s.transport.prepare;
  s.transport.find = async (row) => {
    lookups.push([row.id, [...(row.signedEventIds ?? [])]]);
    return null;
  };
  s.transport.prepare = async (row) => {
    const event = await prepare(row);
    return {
      ...event,
      intendedAt: row.intendedAt,
      root: row.resolveRoot ? "relay-root" : row.message.rootEventId,
      parent: row.message.parentEventId,
    };
  };
  s.transport.publish = async (row) => {
    if (row.signedEvent.root !== "relay-root") throw new Error(ROOT_ERROR);
    stored.set(row.signedEvent.id, structuredClone(row.signedEvent));
  };
  const engine = s.build();
  for (let i = 0; i < 5; i++) await engine.drain();
  assert.deepEqual(await s.storage.all(), []);
  assert.deepEqual(
    [...stored.values()].map((e) => [
      e.content,
      e.parent,
      e.root,
      e.intendedAt,
    ]),
    [
      ["reply 1", "nested-parent", "relay-root", 10],
      ["reply 2", "nested-parent", "relay-root", 10],
    ],
  );
  // Every re-signed version is preceded by a lookup of all earlier ids.
  const last = lookups.filter(([id]) => id === "reply-1").at(-1)[1];
  assert.deepEqual(last.slice(0, 2), ["old-a", "old-b"]);
  assert.equal(last.length, 3);
});

test("a second root refusal is terminal, visible and never loops", async () => {
  const s = fixture([storedReplies()[0]]);
  let publishes = 0;
  s.transport.publish = async () => {
    publishes++;
    throw new Error(ROOT_ERROR);
  };
  const engine = s.build();
  for (let i = 0; i < 6; i++) await engine.drain();
  assert.equal(publishes, 2);
  const [row] = await s.storage.all();
  assert.equal(row.state, "failed");
  assert.equal(row.error, ROOT_ERROR);
  assert.equal(row.message.content, "reply 1");
});

test("an unresolvable parent leaves the reply unsent with its reason", async () => {
  const s = fixture([{ ...storedReplies()[0], resolveRoot: true }]);
  s.transport.prepare = async () => {
    throw new Error("parent event not found");
  };
  await s.build().drain();
  const [row] = await s.storage.all();
  assert.equal(row.error, "parent event not found");
  assert.equal(s.calls.filter(([kind]) => kind === "publish").length, 0);
});

for (const [error, state] of [
  ["relay returned 400 Bad Request: invalid: reply parent not found", "failed"],
  ["relay returned 403 Forbidden: restricted", "failed"],
  ["relay returned 408 Request Timeout", "waiting"],
  ["relay returned 425 Too Early", "waiting"],
  ["relay rate-limited: retry in 5s", "waiting"],
  [
    "relay returned 400 Bad Request: invalid: db error looking up parent: x",
    "waiting",
  ],
  [
    "relay returned 400 Bad Request: invalid: event timestamp too far from server time",
    "waiting",
  ],
  [
    "relay returned 400 Bad Request: restricted: community writes are fenced",
    "waiting",
  ],
  ["relay returned 502 Bad Gateway", "waiting"],
  ["relay unreachable: request timed out", "waiting"],
])
  test(`publish answer is classified: ${error}`, async () => {
    const s = fixture();
    s.transport.publish = async () => {
      throw new Error(error);
    };
    await s.build().drain();
    const [row] = await s.storage.all();
    assert.equal(row.state, state);
    assert.equal(row.deliveryUncertain, state === "waiting");
    assert.equal(row.signedEvent.id, "signed-1");
  });

test("a refused lookup never clears delivery uncertainty", async () => {
  const s = fixture();
  s.transport.publish = async () => {
    throw new Error("socket died");
  };
  await s.build().drain();
  s.advance();
  s.transport.find = async () => {
    throw new Error("relay returned 403 Forbidden: forbidden");
  };
  await s.build().drain();
  assert.equal((await s.storage.all())[0].deliveryUncertain, true);
});

const quick = Object.fromEntries(
  Object.keys(DEFAULT_DEADLINES).map((key) => [key, 25]),
);
test("a publish that never settles times out, keeps its id and frees the worker", async () => {
  const s = fixture([{ ...record(), attachments: [] }]);
  const ids = [];
  s.transport.publish = (row) => {
    ids.push(row.signedEvent.id);
    return new Promise(() => {});
  };
  await s.build(quick).drain();
  const [row] = await s.storage.all();
  assert.equal(row.state, "waiting");
  assert.equal(row.deliveryUncertain, true);
  assert.match(row.error, /Publishing timed out/);
  s.advance();
  s.transport.publish = async (row) => {
    ids.push(row.signedEvent.id);
  };
  await s.build(quick).drain();
  assert.deepEqual(ids, ["signed-1", "signed-1"]);
  assert.deepEqual(await s.storage.all(), []);
});

for (const step of [
  "owns",
  "find",
  "prepare",
  "authorize",
  "prepareAgents",
  "upload",
])
  test(`a hung ${step} cannot hold the drain`, async () => {
    const s = fixture();
    s.transport[step] = () => new Promise(() => {});
    await s.build(quick).drain();
    assert.match((await s.storage.all())[0].error, /timed out/);
    assert.equal(s.calls.filter(([kind]) => kind === "publish").length, 0);
  });

test("rows queued while another lane is stuck are delivered without waiting", async () => {
  const text = (id, sequence, root) => ({
    ...record(id, sequence, { rootEventId: root }),
    attachments: [],
  });
  const s = fixture([1, 2, 3, 4].map((n) => text(`stuck-${n}`, n, `s${n}`)));
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  const publish = s.transport.publish;
  s.transport.publish = async (row) => {
    if (row.id.startsWith("stuck")) await hold;
    return publish(row);
  };
  const engine = s.build();
  const draining = engine.drain();
  await s.storage.add(text("late", 9, "late"));
  engine.rescan();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(s.calls.some(([k, id]) => k === "accepted" && id === "late"));
  release();
  await draining;
  assert.deepEqual(await s.storage.all(), []);
});

test("row status tells the truth about failure, retry and a blocked lane", () => {
  const [head, next] = storedReplies();
  const rows = [head, next];
  const status = outboxSendStatus(head, rows);
  assert.equal(status.label, "Delivery not confirmed · will retry");
  // The relay text is classified, never shown inline; it stays in Details.
  assert.equal(
    status.reason,
    "The thread it replies to changed. Edit the reply, then send it again.",
  );
  assert.equal(status.message.code, "send.thread_moved");
  assert.equal(status.message.details, ROOT_ERROR);
  assert.equal(status.canRetry, true);
  assert.equal(outboxSendStatus(next, rows).label, "Waiting");
  head.state = "failed";
  head.deliveryUncertain = false;
  assert.equal(outboxSendStatus(head, rows).label, "Not sent");
  assert.equal(outboxSendStatus(next, rows).label, "Sending…");
  assert.equal(
    outboxSendStatus({ ...head, state: "sending" }, rows).label,
    "Sending…",
  );
  assert.equal(outboxSendStatus(undefined, rows).label, "Sending…");
});

test("a refusal after an ambiguous attempt is not final until absence is confirmed", async () => {
  const s = fixture([{ ...record(), attachments: [] }]);
  s.transport.publish = async () => {
    throw new Error("relay unreachable: request timed out");
  };
  await s.build().drain();
  const [{ signedEvent }] = await s.storage.all();
  s.advance();
  // The first attempt lands only after the retry's lookup; policy then refuses.
  let lookups = 0;
  s.transport.find = async () =>
    ++lookups === 1 ? null : { event: signedEvent };
  s.transport.publish = async () => {
    throw new Error("relay returned 403 Forbidden: channel archived");
  };
  await s.build().drain();
  const [row] = await s.storage.all();
  assert.equal(row.state, "waiting");
  assert.equal(row.deliveryUncertain, true);
  s.advance(60_000);
  await s.build().drain();
  assert.deepEqual(await s.storage.all(), []);
  assert.equal(s.signatures, 1);
});
