import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import ReactMarkdown from "react-markdown";

import { createMarkdownComponents } from "./markdown.tsx";

const components = createMarkdownComponents();
afterEach(cleanup);

for (const start of [1, 2, 3, 7]) {
  test(`message Markdown preserves ordered-list start ${start}`, () => {
    const markdown = `${start}. Example\n${start + 1}. Next`;
    const { getByRole } = render(
      createElement(ReactMarkdown, { components }, markdown),
    );
    const list = getByRole("list");
    assert.equal(list.tagName, "OL");
    assert.equal(list.start, start);
    assert.equal(
      list.getAttribute("start"),
      start === 1 ? null : String(start),
    );
    assert.ok(list.classList.contains("list-decimal"));
  });
}
