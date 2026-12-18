import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildThreadStatusEvent,
  isThreadStatusEvent,
  openThreadGroup,
  ownSameGlyphStatusIds,
  withOwnPublishedStatus,
  projectThreadStatus,
  projectThreadStatuses,
} from "./threadStatus.ts";

// Mirrored (JSON-equal, biome-formatted) from the slice 0 contract (buzz-thread-status CONTRACT.md
// §9, vectors.json sha256 1516ac80…, glyph amendment 2026-12-11). Refresh this
// file whenever the contract's vectors change.
const { cases } = JSON.parse(
  readFileSync(new URL("./threadStatus.vectors.json", import.meta.url), "utf8"),
);

function trustFrom(context) {
  return {
    members: new Set(context.members ?? []),
    ownerOf: (pubkey) => context.ownedAgents?.[pubkey],
    bridgeSigners: context.bridgePubkey ? [context.bridgePubkey] : [],
  };
}

const toContract = (view) => ({
  status: view.status,
  turn: view.turn,
  agent: view.agent,
  conflict: view.conflict,
  effectiveEventId: view.effectiveEventId,
  history: view.history.map(({ createdAt, ...entry }) => ({
    id: entry.id,
    pubkey: entry.pubkey,
    created_at: createdAt,
    status: entry.status,
    prev: entry.prev,
    turn: entry.turn,
    reason: entry.reason,
    source: entry.source,
    evidence: entry.evidence,
    agent: entry.agent,
    conflict: entry.conflict,
    superseded: entry.superseded,
  })),
});

for (const vector of cases) {
  test(`contract vector: ${vector.name}`, () => {
    const view = projectThreadStatus(
      vector.context.rootId,
      vector.context.channelId,
      vector.events,
      trustFrom(vector.context),
    );
    assert.deepEqual(toContract(view), vector.expected, vector.description);
  });
}

test("vectors are present", () => {
  assert.equal(cases.length, 45);
});

test("projectThreadStatuses matches the single-root projection per vector", () => {
  for (const vector of cases) {
    const trust = trustFrom(vector.context);
    const single = projectThreadStatus(
      vector.context.rootId,
      vector.context.channelId,
      vector.events,
      trust,
    );
    const grouped = projectThreadStatuses(
      vector.events,
      new Map([[vector.context.rootId, vector.context.channelId]]),
      trust,
    ).get(vector.context.rootId);
    if (single.effectiveEventId === null) {
      assert.equal(grouped, undefined, vector.name);
    } else {
      assert.deepEqual(grouped, single, vector.name);
    }
  }
});

const hex = (c) => c.repeat(64);
const ROOT = hex("1");
const CHANNEL = "chan-under-test";
const ME = hex("a");
const NORA = hex("b");

test("members unknown fails closed", () => {
  const event = {
    id: hex("9"),
    kind: 7,
    pubkey: ME,
    created_at: 10,
    content: "🔵",
    ...buildThreadStatusEvent({
      rootId: ROOT,
      channelId: CHANNEL,
      state: "open",
      prevEventId: null,
    }),
  };
  const view = projectThreadStatus(ROOT, CHANNEL, [event], {
    members: null,
    ownerOf: () => undefined,
    bridgeSigners: [],
  });
  assert.equal(view.effectiveEventId, null);
});

test("buildThreadStatusEvent writes the contract wire and round-trips", () => {
  const built = buildThreadStatusEvent({
    rootId: ROOT,
    channelId: CHANNEL,
    state: "open",
    prevEventId: hex("7"),
    turn: [NORA, NORA.toUpperCase(), "not-a-key"],
    reason: "needs\nreview",
  });
  assert.equal(built.kind, 7);
  assert.equal(built.content, "\u2754");
  assert.deepEqual(built.tags, [
    ["e", ROOT],
    ["h", CHANNEL],
    ["buzz:thread-status", "1", "open"],
    ["buzz:prev-status", hex("7")],
    ["buzz:turn", NORA],
    ["buzz:status-source", "user"],
    ["buzz:status-reason", "needs review"],
  ]);
  assert.ok(isThreadStatusEvent(built));
  const view = projectThreadStatus(
    ROOT,
    CHANNEL,
    [{ id: hex("8"), pubkey: ME, created_at: 5, ...built }],
    { members: new Set([ME]), ownerOf: () => undefined, bridgeSigners: [] },
  );
  assert.equal(view.status, "open");
  assert.deepEqual(view.turn, [NORA]);
  assert.equal(view.history[0].reason, "needs review");
  assert.equal(
    buildThreadStatusEvent({
      rootId: ROOT,
      channelId: CHANNEL,
      state: "open",
      prevEventId: null,
    }).content,
    "🔵",
  );
});

test("ownSameGlyphStatusIds picks only my accepted entries with that glyph", () => {
  const entry = (id, pubkey, status, turn = []) => ({
    id,
    pubkey,
    createdAt: 1,
    status,
    prev: "none",
    turn,
    reason: null,
    source: null,
    evidence: null,
    agent: null,
    conflict: false,
    superseded: false,
  });
  const history = [
    entry(hex("2"), ME, "done"),
    entry(hex("3"), NORA, "done"),
    entry(hex("4"), ME, "in-progress"),
    entry(hex("5"), ME, "open", [NORA]),
    entry(hex("6"), ME, "open"),
    { ...entry(hex("7"), ME, "done"), superseded: true },
  ];
  assert.deepEqual(ownSameGlyphStatusIds(history, ME, "\u2611\uFE0F"), [
    hex("2"),
  ]);
  assert.deepEqual(ownSameGlyphStatusIds(history, ME, "\u2754"), [hex("5")]);
  assert.deepEqual(ownSameGlyphStatusIds(history, ME, "🔵"), [hex("6")]);
  assert.deepEqual(ownSameGlyphStatusIds(history, ME, "🚫"), []);
});

test("glyphs follow the contract table and never reuse bridge reaction glyphs", () => {
  const glyph = (state, turn = []) =>
    buildThreadStatusEvent({
      rootId: ROOT,
      channelId: CHANNEL,
      state,
      prevEventId: null,
      turn,
    }).content;
  // CONTRACT §1.2 (with the 2026-12-11 glyph amendment).
  assert.equal(glyph("open", [NORA]), "\u2754");
  assert.equal(glyph("open"), "\u{1F535}");
  assert.equal(glyph("in-progress"), "\u231B");
  assert.equal(glyph("done"), "\u2611\uFE0F");
  assert.equal(glyph("closed"), "\u{1F6AB}");
  assert.equal(glyph("none"), "\u25AB\uFE0F");
  const bridgeReactions = [
    "\u2753",
    "\u23F3",
    "\u2705",
    "\u{1F44D}",
    "\u{1F440}",
  ];
  for (const state of ["open", "in-progress", "done", "closed", "none"])
    for (const turn of [[], [NORA]])
      assert.ok(!bridgeReactions.includes(glyph(state, turn)), state);
});

test("openThreadGroup derives Needs you / Waiting / In progress per viewer", () => {
  assert.equal(
    openThreadGroup({ status: "open", turn: [ME] }, ME),
    "needs-you",
  );
  assert.equal(
    openThreadGroup({ status: "open", turn: [NORA] }, ME),
    "waiting",
  );
  assert.equal(openThreadGroup({ status: "open", turn: [] }, ME), "waiting");
  assert.equal(
    openThreadGroup({ status: "in-progress", turn: [ME] }, ME),
    "in-progress",
  );
  assert.equal(openThreadGroup({ status: "done", turn: [] }, ME), null);
  assert.equal(openThreadGroup({ status: "closed", turn: [] }, ME), null);
});

test("withOwnPublishedStatus chains the next change from my unechoed event, then yields to the projection", () => {
  const trust = {
    members: new Set([ME]),
    ownerOf: () => undefined,
    bridgeSigners: [],
  };
  const first = {
    id: hex("8"),
    pubkey: ME,
    created_at: 5,
    sig: "",
    ...buildThreadStatusEvent({
      rootId: ROOT,
      channelId: CHANNEL,
      state: "open",
      prevEventId: null,
    }),
  };
  const before = projectThreadStatus(ROOT, CHANNEL, [first], trust);
  const mine = {
    id: hex("9"),
    pubkey: ME,
    created_at: 6,
    sig: "",
    ...buildThreadStatusEvent({
      rootId: ROOT,
      channelId: CHANNEL,
      state: "done",
      prevEventId: first.id,
    }),
  };
  const pending = withOwnPublishedStatus(before, mine, ROOT, CHANNEL);
  assert.equal(pending.effectiveEventId, mine.id);
  assert.equal(pending.status, "done");
  assert.deepEqual(
    pending.history.map((entry) => entry.id),
    [first.id, mine.id],
  );
  const echoed = projectThreadStatus(ROOT, CHANNEL, [first, mine], trust);
  assert.equal(withOwnPublishedStatus(echoed, mine, ROOT, CHANNEL), echoed);
  assert.equal(withOwnPublishedStatus(before, null, ROOT, CHANNEL), before);
});
