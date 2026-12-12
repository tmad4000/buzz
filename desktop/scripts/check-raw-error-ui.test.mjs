import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  compareToAllowlist,
  countRawErrorSites,
  scanRawErrorSites,
} from "./raw-error-ui-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const allowlist = JSON.parse(
  fs.readFileSync(path.join(__dirname, "raw-error-ui-allowlist.json"), "utf8"),
);

test("no new raw error text reaches the desktop UI (allowlist only shrinks)", () => {
  const problems = compareToAllowlist(
    scanRawErrorSites(projectRoot),
    allowlist,
  );
  assert.deepEqual(problems, []);
});

test("the ratchet counts each raw-error display pattern", () => {
  for (const line of [
    "toast.error(String(error));",
    "toast.error(String(e))",
    "setError(error.message);",
    "setError(error?.message);",
    "setError((e as Error).message);",
    "{mutation.error.message}",
    "label = err.toString();",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source-text fixture
    "`Upload failed: ${error}`",
  ])
    assert.equal(countRawErrorSites(line), 1, line);
  assert.equal(
    countRawErrorSites("const raw = error.message; // raw-error-ok: classify"),
    0,
  );
  assert.equal(countRawErrorSites("// error.message in a comment"), 0);
  assert.equal(countRawErrorSites('toastError(error, { area: "pin" });'), 0);
});

test("a new site, a grown file, or a stale allowance each fail", () => {
  assert.equal(compareToAllowlist({ "src/a.tsx": 1 }, {}).length, 1);
  assert.equal(
    compareToAllowlist({ "src/a.tsx": 3 }, { "src/a.tsx": 2 }).length,
    1,
  );
  assert.match(
    compareToAllowlist({ "src/a.tsx": 1 }, { "src/a.tsx": 2 })[0],
    /Lower it/,
  );
  assert.deepEqual(
    compareToAllowlist({ "src/a.tsx": 2 }, { "src/a.tsx": 2 }),
    [],
  );
});

test("the surfaces moved onto the catalogue stay off the allowlist", () => {
  for (const file of [
    "src/features/messages/ui/MessageSendStatus.tsx",
    "src/features/messages/outbox/OutboxRows.tsx",
    "src/features/messages/outbox/OutboxEditor.tsx",
    "src/features/messages/pins/PinMenuItem.tsx",
    "src/features/messages/pins/PinnedBar.tsx",
    "src/features/moderation/ui/MessageModerationMenuItems.tsx",
    "src/features/settings/hooks/use-updater.ts",
  ])
    assert.equal(allowlist[file], undefined, file);
});
