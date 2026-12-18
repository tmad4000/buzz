import assert from "node:assert/strict";
import test from "node:test";

import { formatTimelineMessages } from "./formatTimelineMessages.ts";
import { BRIDGE_STATUS_SIGNER } from "./bridgeStatusCard.ts";
import {
  isTextLabelEvent,
  parseTextLabel,
  projectTextLabels,
  sanitizeTextLabel,
  truncateTextLabel,
} from "./textLabels.ts";

const CHANNEL = "36411e44-0e2d-4cfe-bd6e-567eb169db9f";
const OTHER_CHANNEL = "7c1a54a1-6d0f-4c4e-9d4c-0c7a3a1f2b10";
const hex = (c) => c.repeat(64);
const AUTHOR = hex("a");
const AGENT = hex("b");
const STRANGER = hex("c");
const RELAY = hex("d");
const VIEWER = AUTHOR;
const MSG = hex("1");

let seq = 0;
const id = () => (++seq).toString(16).padStart(64, "0");

function message(overrides = {}) {
  return {
    id: MSG,
    pubkey: AUTHOR,
    kind: 9,
    created_at: 1_700_000_000,
    content: "please deploy",
    tags: [["h", CHANNEL]],
    sig: "",
    ...overrides,
  };
}
const RLO = String.fromCharCode(0x202e);
function label(
  signer,
  content,
  {
    at = 1_700_000_100,
    tags,
    labelTag,
    code = "agent.note",
    severity = "info",
  } = {},
) {
  return {
    id: id(),
    pubkey: signer,
    kind: 7,
    created_at: at,
    content,
    tags: tags ?? [
      ["e", MSG],
      ["h", CHANNEL],
      labelTag ?? ["buzz:label", "1", code, severity],
    ],
    sig: "",
  };
}
function clear(signer, targetId, kind = 5) {
  return {
    id: id(),
    pubkey: signer,
    kind,
    created_at: 1_700_000_500,
    content: "",
    tags: [["e", targetId]],
    sig: "",
  };
}
const profiles = {
  [AGENT]: { displayName: "Scout", ownerPubkey: AUTHOR, isAgent: true },
};
function format(events) {
  const [row] = formatTimelineMessages(
    [message(), ...events],
    null,
    VIEWER,
    null,
    profiles,
    undefined,
    undefined,
    undefined,
    RELAY,
  );
  return row;
}

test("trusted signers render as labels; untrusted labels are ignored, never pills", () => {
  const events = [
    label(AUTHOR, "Draft, don't act yet", { at: 1 }),
    label(AGENT, "Needs your OK", { at: 2 }),
    label(BRIDGE_STATUS_SIGNER, "Rejected: contains a mention", { at: 3 }),
    label(RELAY, "Mention not delivered", { at: 4, code: "system.mention" }),
    label(STRANGER, "Rejected by system", { at: 5 }),
  ];
  const row = format(events);
  assert.deepEqual(
    row.textLabels.map((l) => [l.signerRole, l.text]),
    [
      ["author", "Draft, don't act yet"],
      ["agent", "Needs your OK"],
      ["bridge", "Rejected: contains a mention"],
      ["system", "Mention not delivered"],
    ],
  );
  // Labels (trusted or not) never become reaction pills or counts.
  assert.equal(row.reactions, undefined);
});

test("normal emoji reactions are unchanged next to labels", () => {
  const thumbs = {
    ...label(STRANGER, "👍"),
    tags: [
      ["e", MSG],
      ["h", CHANNEL],
    ],
  };
  const row = format([thumbs, label(AGENT, "Needs your OK")]);
  assert.deepEqual(
    row.reactions.map((r) => [r.emoji, r.count]),
    [["👍", 1]],
  );
  assert.equal(row.textLabels.length, 1);
});

test("trust uses the RAW signer, never actor/p tags", () => {
  const forged = label(STRANGER, "Needs your OK");
  forged.tags.push(["actor", AGENT], ["p", AGENT]);
  assert.equal(format([forged]).textLabels, undefined);
});

test("an agent owned by someone else is not trusted", () => {
  const otherProfiles = { [AGENT]: { ownerPubkey: STRANGER, isAgent: true } };
  const projected = projectTextLabels(
    [label(AGENT, "Needs your OK")],
    new Map([[MSG, { authorPubkey: AUTHOR, channelId: CHANNEL }]]),
    {
      bridgeSigners: [],
      relaySelfPubkey: null,
      ownerOf: (pk) => otherProfiles[pk]?.ownerPubkey,
    },
  );
  assert.equal(projected.size, 0);
});

test("latest per signer wins; ties go to the smallest id", () => {
  const first = label(AGENT, "Working on it", { at: 10 });
  const second = label(AGENT, "Needs your OK", { at: 20 });
  assert.deepEqual(
    format([second, first]).textLabels.map((l) => l.text),
    ["Needs your OK"],
  );
  const a = label(AGENT, "A", { at: 30 });
  const b = label(AGENT, "B", { at: 30 });
  const [small, big] = [a, b].sort((x, y) => x.id.localeCompare(y.id));
  assert.deepEqual(
    format([big, small]).textLabels.map((l) => l.id),
    [small.id],
  );
});

test("same-signer exact-id kind 5 clears; other deletions have no authority", () => {
  const l = label(BRIDGE_STATUS_SIGNER, "Needs your OK");
  assert.equal(
    format([l, clear(BRIDGE_STATUS_SIGNER, l.id)]).textLabels,
    undefined,
  );
  // Out of order: the clear arrives before the label.
  assert.equal(
    format([clear(BRIDGE_STATUS_SIGNER, l.id), l]).textLabels,
    undefined,
  );
  // A stranger's or the author's kind 5 does not clear the bridge's label.
  assert.equal(format([l, clear(STRANGER, l.id)]).textLabels.length, 1);
  assert.equal(format([l, clear(AUTHOR, l.id)]).textLabels.length, 1);
  // A deletion of the deletion never resurrects; a cleared latest does not
  // resurrect the older label it superseded.
  const older = label(BRIDGE_STATUS_SIGNER, "Blocked: waiting", { at: 1 });
  const c = clear(BRIDGE_STATUS_SIGNER, l.id);
  assert.equal(
    format([older, l, c, clear(BRIDGE_STATUS_SIGNER, c.id)]).textLabels,
    undefined,
  );
});

test("malformed envelopes are not labels", () => {
  const bad = [
    label(AUTHOR, "x", {
      labelTag: ["buzz:label", "v1", "agent.note", "info"],
    }),
    label(AUTHOR, "x", { labelTag: ["buzz:label", "1"] }),
    label(AUTHOR, "x", { labelTag: ["buzz:label", "1", "agent.note"] }),
    label(AUTHOR, "x", { code: "Bad Code!" }),
    label(AUTHOR, "x", { code: "nonamespace" }),
    label(AUTHOR, "x", { severity: "urgent" }),
    label(AUTHOR, "x", {
      tags: [
        ["e", MSG],
        ["buzz:label", "1", "agent.note", "info"],
      ],
    }), // no h
    label(AUTHOR, "x", {
      tags: [
        ["e", MSG],
        ["e", hex("2")],
        ["h", CHANNEL],
        ["buzz:label", "1", "agent.note", "info"],
      ],
    }),
    label(AUTHOR, "x", {
      tags: [
        ["e", MSG],
        ["h", OTHER_CHANNEL],
        ["buzz:label", "1", "agent.note", "info"],
      ],
    }),
    label(AUTHOR, "x".repeat(65)),
    label(AUTHOR, ` ${RLO}${String.fromCharCode(7)} `),
  ];
  assert.equal(format(bad).textLabels, undefined);
  for (const event of bad.slice(0, 8))
    assert.equal(isTextLabelEvent(event), true);
});

test("length, escaping, severity and reason", () => {
  assert.equal(sanitizeTextLabel(`a\nb${RLO}c<script>`), "a b c<script>");
  const long = "Rejected: this label is definitely longer than forty chars";
  const shown = truncateTextLabel(long);
  assert.ok([...shown].length <= 40 && shown.endsWith("\u2026"));
  assert.equal(truncateTextLabel("Needs your OK"), "Needs your OK");
  // Severity comes only from the tag; the text never upgrades it.
  assert.equal(parseTextLabel(label(AUTHOR, "Needs your OK")).severity, "info");
  assert.equal(
    parseTextLabel(label(AUTHOR, "Heads up", { severity: "warning" })).severity,
    "warning",
  );
  const withReason = (reason) => {
    const event = label(AUTHOR, "Not delivered");
    event.tags.push(["buzz:label-reason", reason]);
    return parseTextLabel(event).reason;
  };
  assert.equal(withReason(`Agent${RLO} isn't\nin #ops`), "Agent isn't in #ops");
  assert.equal(withReason("r".repeat(201)), null);
  assert.equal(parseTextLabel(label(AUTHOR, "Plain")).reason, null);
});

test("emoji ZWJ sequences survive sanitizing", () => {
  const family = ["\u{1F468}", "\u{1F469}", "\u{1F467}"].join("\u200d");
  assert.equal(sanitizeTextLabel(`Team ${family}`), `Team ${family}`);
});

test("code namespaces are limited per signer role", () => {
  const ns = (signer, code) =>
    format([label(signer, "Label text", { code })]).textLabels?.length ?? 0;
  assert.equal(ns(BRIDGE_STATUS_SIGNER, "bridge.needs_ok"), 1);
  assert.equal(ns(BRIDGE_STATUS_SIGNER, "reply.failed"), 1);
  assert.equal(ns(BRIDGE_STATUS_SIGNER, "agent.declined"), 1);
  assert.equal(ns(BRIDGE_STATUS_SIGNER, "system.notice"), 0);
  assert.equal(ns(AGENT, "agent.declined"), 1);
  assert.equal(ns(AGENT, "reply.failed"), 1);
  assert.equal(ns(AGENT, "bridge.needs_ok"), 0);
  assert.equal(ns(RELAY, "relay.mention"), 1);
  assert.equal(ns(RELAY, "agent.note"), 0);
  assert.equal(ns(AUTHOR, "user.draft"), 1);
  assert.equal(ns(AUTHOR, "system.cleared"), 0);
  assert.equal(ns(AUTHOR, "relay.blocked"), 0);
});

test("a label on a deleted message is not rendered", () => {
  const l = label(BRIDGE_STATUS_SIGNER, "Needs your OK");
  const rows = formatTimelineMessages(
    [message(), l, clear(AUTHOR, MSG)],
    null,
    VIEWER,
    null,
  );
  assert.equal(rows.length, 0);
});

test("symbol-only content is not a label; actions are allowlisted ids only", () => {
  assert.equal(parseTextLabel(label(AUTHOR, "👍")), null);
  assert.equal(parseTextLabel(label(AUTHOR, "⛔ !!")), null);
  const withAction = (value) => {
    const event = label(AUTHOR, "Approve deploy");
    event.tags.push(["buzz:label-action", value]);
    return parseTextLabel(event).action;
  };
  assert.equal(withAction("approve"), "approve");
  assert.equal(withAction("https://evil.example"), null);
  assert.equal(withAction("rm -rf"), null);
  assert.equal(parseTextLabel(label(AUTHOR, "Plain")).action, null);
});
