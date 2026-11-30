import { test } from "node:test";
import assert from "node:assert/strict";
import { readViews, viewDocument } from "./view.ts";

test("personal view retains a grid, but cannot embed executable or remote content", () => {
  const html = viewDocument(
    '<style>.grid{display:grid}</style><section class="grid" onload="bad()"><details open><summary>Source</summary>Approval</details></section><a href="https://private.invalid">text</a><script>bad()</script><meta http-equiv="refresh" content="0;url=https://private.invalid"><svg><script>bad()</script></svg><iframe src="https://private.invalid"></iframe>',
  );
  assert.match(html, /default-src 'none'/);
  assert.match(html, /<section class="grid"><details open/);
  assert.doesNotMatch(
    html,
    /private\.invalid|bad\(\)|onload|<script|<iframe|<svg/,
  );
});
test("corrupt saved views do not prevent returning to the original", () => {
  assert.deepEqual(readViews({ getItem: () => "{" }, "a"), []);
  const good = { id: "one", code: "function renderBuzz(){}", title: "My view" };
  assert.deepEqual(
    readViews({ getItem: () => JSON.stringify([{}, good]) }, "a"),
    [good],
  );
});
