import assert from "node:assert/strict";
import test from "node:test";

import { finalizeEvent, getPublicKey } from "nostr-tools/pure";

import {
  looksLikeBareDomain,
  verifyWebsiteContact,
  websiteRecipientDraft,
} from "./websiteRecipient.ts";

const sk = (byte) => Uint8Array.from({ length: 32 }, () => byte);
const DOMAIN_SK = sk(1);
const OTHER_SK = sk(2);
const DOMAIN_KEY = getPublicKey(DOMAIN_SK);
const AGENT = "a".repeat(64);
const HOST_OWNER = "b".repeat(64);
const NOW = 1_800_000_000;

test("dotted personal names stay directory searches", () => {
  for (const name of ["j.smith", "ann.lee", "mary.jane", "first.last"]) {
    assert.equal(websiteRecipientDraft(name), null, name);
  }
});

test("bare domains with country or common TLDs become website drafts", () => {
  for (const domain of ["united.com", "bbc.co.uk", "airline.example", "x.io"]) {
    assert.equal(websiteRecipientDraft(domain)?.domain, domain, domain);
  }
  assert.equal(looksLikeBareDomain("united.com"), true);
  assert.equal(looksLikeBareDomain("j.smith"), false);
});

test("a scheme or a path always marks a website", () => {
  assert.equal(websiteRecipientDraft("https://j.smith")?.domain, "j.smith");
  assert.equal(
    websiteRecipientDraft("brand.airline/baggage")?.domain,
    "brand.airline",
  );
});

test("page URLs drop query, fragment and credentials; token paths are not read", () => {
  const draft = websiteRecipientDraft(
    "https://user:pw@united.com/baggage/carry-on?ref=ABC123#fees",
  );
  assert.equal(draft?.lookupUrl, null, "credentials disable reading");
  const clean = websiteRecipientDraft(
    "https://united.com/baggage/carry-on?ref=ABC123#fees",
  );
  assert.equal(clean?.pageUrl, "https://united.com/baggage/carry-on");
  assert.equal(clean?.path, "/baggage/carry-on");
  const booking = websiteRecipientDraft("https://united.com/booking/xyz");
  assert.equal(booking?.pageUrl, null);
  assert.equal(booking?.lookupUrl, "https://united.com");
});

test("a self-hosted designation verifies to the domain key", () => {
  const contact = verifyWebsiteContact(
    "airline.example",
    { names: { _: DOMAIN_KEY, agent: AGENT } },
    NOW,
  );
  assert.equal(contact.ownerPubkey, DOMAIN_KEY);
  assert.equal(contact.host, "airline.example");
});

test("no designated agent is reported, not guessed", () => {
  assert.throws(
    () => verifyWebsiteContact("library.example", { names: { _: DOMAIN_KEY } }),
    /hasn't designated/,
  );
});

function delegation(signer, overrides = {}) {
  const expiration = String(overrides.expiration ?? NOW + 3600);
  return finalizeEvent(
    {
      kind: 30078,
      created_at: overrides.createdAt ?? NOW - 60,
      content: "",
      tags: [
        ["d", "buzz-website-agent:v1:airline.example"],
        ["p", AGENT],
        ["owner", HOST_OWNER],
        ["host", "agent-host.example"],
        ["expiration", expiration],
      ],
    },
    signer,
  );
}

function delegated(event) {
  return {
    names: { _: DOMAIN_KEY, agent: AGENT },
    buzz_agent: { host: "agent-host.example", delegation: event },
  };
}

test("a delegation signed by the domain key binds a separate hosting owner", () => {
  const contact = verifyWebsiteContact(
    "airline.example",
    delegated(delegation(DOMAIN_SK)),
    NOW,
  );
  assert.equal(contact.ownerPubkey, HOST_OWNER);
  assert.equal(contact.host, "agent-host.example");
});

test("forged, expired or future delegations take the private-help path", () => {
  for (const [label, event] of [
    ["forged signer", delegation(OTHER_SK)],
    ["expired", delegation(DOMAIN_SK, { expiration: NOW - 1 })],
    ["from the future", delegation(DOMAIN_SK, { createdAt: NOW + 60 })],
  ]) {
    assert.throws(
      () => verifyWebsiteContact("airline.example", delegated(event), NOW),
      /Couldn't verify/,
      label,
    );
  }
  // Delegations arrive as JSON from the site; round-trip like the network so
  // nostr-tools' in-memory "verified" cache from signing cannot mask tampering.
  const tampered = JSON.parse(JSON.stringify(delegation(DOMAIN_SK)));
  tampered.tags[2] = ["owner", "c".repeat(64)];
  assert.throws(
    () => verifyWebsiteContact("airline.example", delegated(tampered), NOW),
    /Couldn't verify/,
  );
});
