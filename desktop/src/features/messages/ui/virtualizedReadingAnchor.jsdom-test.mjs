import assert from "node:assert/strict";
import { test } from "node:test";
import { hasVirtualizedReadingInput } from "./virtualizedReadingAnchor.ts";

test("a focused control inside [data-holds-reading-position] counts as reading input", () => {
  const scroller = document.createElement("div");
  scroller.innerHTML = `
    <div data-testid="inline-thread">
      <div data-holds-reading-position=""><button id="all">Show all 55 replies</button></div>
      <button id="plain">Show replies</button>
    </div>`;
  document.body.append(scroller);
  try {
    scroller.querySelector("#plain").focus();
    assert.equal(
      hasVirtualizedReadingInput(scroller),
      false,
      "an unmarked inline-thread button still lets the timeline follow the bottom",
    );
    scroller.querySelector("#all").focus();
    assert.equal(hasVirtualizedReadingInput(scroller), true);
    const outside = document.createElement("div");
    outside.setAttribute("data-holds-reading-position", "");
    outside.innerHTML = "<button>Elsewhere</button>";
    document.body.append(outside);
    outside.querySelector("button").focus();
    assert.equal(
      hasVirtualizedReadingInput(scroller),
      false,
      "only marked controls inside this scroller count",
    );
    outside.remove();
  } finally {
    scroller.remove();
  }
});
