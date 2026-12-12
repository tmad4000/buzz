import assert from "node:assert/strict";
import test from "node:test";

import { AREA_TITLES, CAUSES, renderCopy } from "./catalogue.ts";
import {
  HttpStatusError,
  classifyError,
  toUserMessage,
  userMessageText,
} from "./toUserMessage.ts";

// ── Catalogue rules (REPORT-MESSAGE-STANDARD §2.1, §2.6.3) ─────────────────

const BANNED_COPY =
  /\bError:|Exception|Failed to|\b\d{3}\b|!|Oops|Something went wrong/;

function templates() {
  const out = [];
  for (const [area, title] of Object.entries(AREA_TITLES))
    out.push({ key: `area.${area}`, kind: "title", template: title });
  for (const [code, cause] of Object.entries(CAUSES)) {
    out.push({ key: code, kind: "reason", template: cause.reason });
    out.push({ key: code, kind: "next", template: cause.next });
  }
  return out;
}

test("every catalogue template, filled or fallen back, obeys the copy rules", () => {
  const LIMIT = { title: 60, reason: 120, next: 120 };
  const filled = {
    channel: "design",
    community: "Ideaflow",
    file: "photo.heic",
    agent: "Scout",
    seconds: 4,
  };
  for (const { key, kind, template } of templates()) {
    for (const text of [renderCopy(template, filled), renderCopy(template)]) {
      assert.ok(text.length > 0, `${key} ${kind} is empty`);
      assert.ok(text.length <= LIMIT[kind], `${key} ${kind} too long: ${text}`);
      assert.doesNotMatch(text, BANNED_COPY, `${key} ${kind}: ${text}`);
      assert.doesNotMatch(text, /\{\w+\}/, `${key} ${kind} leaks a slot`);
    }
  }
});

test("error and blocked causes have a reason and a next step", () => {
  for (const [code, cause] of Object.entries(CAUSES)) {
    if (cause.severity !== "error" && cause.severity !== "blocked") continue;
    assert.ok(cause.reason.text, `${code} reason`);
    assert.ok(cause.next.text, `${code} next`);
  }
});

test("a template with an unfilled slot falls back instead of leaking it", () => {
  assert.equal(
    renderCopy(AREA_TITLES.upload, { file: "photo.heic" }),
    "photo.heic wasn't attached",
  );
  assert.equal(renderCopy(AREA_TITLES.upload, {}), "Attachment not added");
});

// ── Mapper: relay prefixes (§2.4) ─────────────────────────────────────────

const RELAY_CASES = [
  [
    "relay rejected event: blocked: not a member of this group",
    "relay.blocked.not_member",
  ],
  ["blocked: policy", "relay.blocked"],
  ["restricted: channel access revoked", "relay.access_revoked"],
  ["restricted: only admins may pin", "relay.restricted"],
  ["auth-required: sign in first", "relay.auth"],
  ["Relay authentication rejected.", "relay.auth"],
  ["rate-limited: quota exceeded; retry in 4s", "relay.rate_limited"],
  ["relay returned 400 Bad Request: invalid: bad tag", "relay.invalid"],
  ["invalid: root tag does not match thread ancestry", "send.thread_moved"],
  ["unsupported: kind 30023", "relay.unsupported"],
  ["pow: difficulty 20 required", "relay.unsupported"],
  ["relay unreachable: connection refused", "relay.offline"],
  ["Failed to fetch", "relay.offline"],
];

for (const [raw, code] of RELAY_CASES) {
  test(`relay text "${raw}" maps to ${code}`, () => {
    assert.equal(classifyError(new Error(raw)).code, code);
    assert.equal(classifyError(raw).code, code, "plain strings too");
  });
}

test("a rate-limit hint becomes the countdown in the next step", () => {
  const message = toUserMessage(
    new Error("rate-limited: quota exceeded; retry in 4s"),
    { area: "send" },
  );
  assert.equal(message.next, "Buzz will retry in 4s.");
  assert.equal(message.severity, "warning");
  const noHint = toUserMessage("rate-limited: slow down", { area: "send" });
  assert.equal(noHint.next, "Wait a moment, then try again.");
});

// ── Mapper: HTTP classes ──────────────────────────────────────────────────

const HTTP_CASES = [
  ["relay returned 401 Unauthorized", "http.unauthorized"],
  ["Fork release check failed (403)", "http.forbidden"],
  ["relay returned 404 Not Found", "http.not_found"],
  ["Error: relay returned 413 Payload Too Large", "http.too_large"],
  ["relay returned 429 Too Many Requests", "relay.rate_limited"],
  ["relay returned 502 Bad Gateway", "http.server"],
  ["relay returned 503 Service Unavailable: query timed out", "http.server"],
];

for (const [raw, code] of HTTP_CASES) {
  test(`HTTP text "${raw}" maps to ${code}`, () => {
    assert.equal(classifyError(new Error(raw)).code, code);
  });
}

test("a typed HttpStatusError maps by status and keeps the path in Details only", () => {
  const message = toUserMessage(
    new HttpStatusError(403, "/admin/api/reports?status=open"),
    { area: "moderation" },
  );
  assert.equal(message.code, "http.forbidden");
  assert.equal(message.title, "Reports didn't load");
  assert.ok(message.details.includes("/admin/api/reports"));
  assert.ok(message.details.includes("403"));
  assert.doesNotMatch(userMessageText(message), /admin\/api|403/);
});

// ── Mapper: timeouts, outbox, agents, unknown ─────────────────────────────

test("timeouts, outbox states and agent failures map to their codes", () => {
  assert.equal(
    classifyError(new Error("Publishing timed out after 60s.")).code,
    "timeout",
  );
  assert.equal(
    classifyError(new Error("Community changed; waiting to reconnect.")).code,
    "send.community_changed",
  );
  assert.equal(
    classifyError("Waiting for this community's account to be available.").code,
    "send.account_unavailable",
  );
  assert.equal(
    classifyError("Scout: No agent runtime available.").code,
    "agent.no_runtime",
  );
  assert.equal(
    classifyError("Agent reported error (code -32002): model gpt-x not found")
      .code,
    "agent.model_missing",
  );
  assert.equal(classifyError("anything", -32001).code, "agent.denied");
});

test("unknown errors get the area title, a next step, and raw text only in Details", () => {
  const raw = "TypeError: Cannot read properties of undefined (reading 'id')";
  const message = toUserMessage(new Error(raw), { area: "pin" });
  assert.equal(message.code, "unknown");
  assert.equal(message.title, "Message not pinned");
  assert.equal(message.reason, "Buzz couldn't finish this.");
  assert.match(message.next, /copy details and send feedback/);
  assert.equal(message.details, raw);
});

test("raw relay text appears only in details, never in title, reason or next", () => {
  const raws = [...RELAY_CASES, ...HTTP_CASES].map(([raw]) => raw);
  for (const raw of raws) {
    const message = toUserMessage(new Error(raw), {
      area: "send",
      vars: { channel: "design" },
    });
    const visible = [message.title, message.reason, message.next].join(" ");
    assert.equal(message.details, raw);
    assert.ok(!visible.includes(raw), `raw text leaked for ${raw}`);
    assert.doesNotMatch(
      visible,
      /blocked:|restricted:|auth-required:|rate-limited:|invalid:|relay returned|\b\d{3}\b/,
    );
  }
});

test("the not-member reason names the channel when the caller knows it", () => {
  const message = toUserMessage(
    new Error("relay rejected event: blocked: not a member"),
    { area: "send", vars: { channel: "design" } },
  );
  assert.equal(message.title, "Message not sent");
  assert.equal(message.reason, "Only members of #design can post here.");
  assert.equal(message.severity, "blocked");
  assert.equal(
    userMessageText(message),
    "Message not sent. Only members of #design can post here. Ask a channel admin to add you.",
  );
});

test("empty errors carry no Details", () => {
  assert.equal(
    toUserMessage(undefined, { area: "generic" }).details,
    undefined,
  );
});

// ── Review fixes: no false relay/HTTP/offline blame, app-owned guidance ──

test("local prose with prefix words, ms durations or 'offline' is not misread", () => {
  for (const raw of [
    "Could not parse invalid: input in the local draft",
    "Upload took (500 ms) longer than expected",
    "Loaded from the offline cache",
    "This draft is blocked: until you pick a recipient",
  ]) {
    const { code } = classifyError(new Error(`Something ${raw}`));
    assert.equal(code, "unknown", raw);
  }
});

test("wrapped relay prefixes and unreachable errors still classify", () => {
  assert.equal(
    classifyError("Error: relay unreachable: VPN needs reauth").code,
    "relay.offline",
  );
  assert.equal(
    classifyError("Scout: relay rejected event: blocked: not a member").code,
    "relay.blocked.not_member",
  );
  assert.equal(
    classifyError("relay rate-limited: retry in 4s").code,
    "relay.rate_limited",
  );
});

test("local timeouts get neutral copy; send timeouts promise no duplicate", () => {
  const local = toUserMessage(new Error("Timed out waiting for loadeddata"), {
    area: "upload",
  });
  assert.equal(local.code, "timeout");
  assert.doesNotMatch(`${local.reason} ${local.next}`, /community|twice/);
  const send = toUserMessage(new Error("Publishing timed out after 60s."), {
    area: "send",
  });
  assert.equal(send.code, "send.timeout");
  assert.match(send.next, /isn't sent twice/);
});

test("app-owned outbox and mention errors keep their specific guidance", () => {
  const cases = [
    [
      "Agent is no longer a participant in this DM. Edit the queued message.",
      "send.agent_left_dm",
      /remove the mention/,
    ],
    [
      "Retry to confirm delivery before editing this message.",
      "send.unconfirmed_edit",
      /Retry first, then edit/,
    ],
    [
      "This message is currently sending.",
      "send.in_flight",
      /Wait for it to finish/,
    ],
    ["Message already sent or deleted.", "send.gone", /Nothing else to do/],
    [
      "This queued edit no longer owns the message.",
      "send.edit_superseded",
      /Open the message again/,
    ],
    [
      "Outbox storage is busy in another window.",
      "send.storage_busy",
      /moment/,
    ],
  ];
  for (const [raw, code, next] of cases) {
    const message = toUserMessage(new Error(raw), { area: "send" });
    assert.equal(message.code, code, raw);
    assert.match(message.next, next, raw);
  }
  const ambiguous = toUserMessage(
    new Error(
      "The mention @Sam is ambiguous. Choose a recipient from the mention picker.",
    ),
    { area: "edit" },
  );
  assert.equal(ambiguous.code, "mention.ambiguous");
  assert.equal(ambiguous.title, "Edit not saved");
  assert.equal(ambiguous.reason, "@Sam matches more than one person.");
});

test("sidebar errors say channels didn't load, not that the connection failed", () => {
  const message = toUserMessage(new Error("unexpected token in JSON"), {
    area: "relay",
    vars: { community: "Ideaflow" },
  });
  assert.equal(message.title, "Channels from Ideaflow didn't load");
});
