import assert from "node:assert/strict";
import test from "node:test";

import {
  composerFailureToast,
  mentionFailureToast,
  getErrorMessage,
  mergeMentionRecipients,
  mentionRevalidationOptions,
} from "./useMentionSendFlow.helpers.ts";

test("composerFailureToast keeps raw text behind Copy details", () => {
  const [title, options] = composerFailureToast(
    new Error("relay returned 413 Payload Too Large"),
    "upload",
    { file: "photo.heic" },
  );
  assert.equal(title, "photo.heic wasn't attached");
  assert.equal(
    options.description,
    "It's larger than the community allows. Choose a smaller file.",
  );
  assert.equal(options.action.label, "Copy details");
});

test("mentionFailureToast names the agents and classifies the first cause", () => {
  const [title, options] = mentionFailureToast([
    "Scout: No agent runtime available.",
  ]);
  assert.equal(title, "Couldn't add Scout to this message");
  assert.equal(
    options.description,
    "No agent runtime is available on this computer. Install or start an agent runtime, then try again.",
  );
});

test("getErrorMessage preserves Tauri string errors", () => {
  assert.equal(
    getErrorMessage(
      "relay returned 415 Unsupported Media Type",
      "Unknown error",
    ),
    "relay returned 415 Unsupported Media Type",
  );
  assert.equal(
    getErrorMessage({ message: "upload rejected" }, "Unknown error"),
    "upload rejected",
  );
  assert.equal(getErrorMessage({}, "Unknown error"), "Unknown error");
});

test("address-locked agents join explicit mentions without duplicating recipients", () => {
  const explicit = ["A".repeat(64), "b".repeat(64)];
  const locked = ["a".repeat(64), "C".repeat(64)];

  assert.deepEqual(mergeMentionRecipients(explicit, locked), [
    "a".repeat(64),
    "b".repeat(64),
    "c".repeat(64),
  ]);
});

test("revalidation carries captured and prepared agent keys independently of the cleared composer", () => {
  const draft = {
    inlineAgentMentionPubkeys: ["A".repeat(64)],
    addressedAgentPubkeys: ["b".repeat(64)],
  };
  assert.deepEqual(mentionRevalidationOptions(draft, "prepare"), {
    phase: "prepare",
    intendedAgentPubkeys: ["a".repeat(64), "b".repeat(64)],
  });
  assert.deepEqual(
    mentionRevalidationOptions(draft, "publish", [
      "a".repeat(64),
      "c".repeat(64),
    ]),
    {
      phase: "publish",
      intendedAgentPubkeys: ["a".repeat(64), "b".repeat(64), "c".repeat(64)],
    },
  );
});
