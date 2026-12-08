import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { render, fireEvent, within, cleanup } from "@testing-library/react";
import { SendToThreadPicker } from "./SendToThreadPicker.tsx";
import {
  composerThreadDestinationControl,
  useComposerThreadDestination,
} from "./ComposerThreadDestination.tsx";

test("simultaneous picker instances keep candidates, choice and disabled ownership local", async () => {
  const calls = [];
  const entries = (id, body) => [
    {
      message: {
        id,
        body,
        author: "Nora",
        createdAt: 100,
        depth: 0,
        time: "now",
        kind: 9,
      },
      summary: null,
    },
  ];
  const left = entries("left-root", "Left release topic");
  const right = entries("right-root", "Right design topic");
  function Harness({ disabled = false }) {
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(
        "section",
        { "data-testid": "left" },
        React.createElement(SendToThreadPicker, {
          entries: left,
          disabled,
          getDraft: () => "release",
          onPick: (id) => calls.push(["left", id]),
        }),
      ),
      React.createElement(
        "section",
        { "data-testid": "right" },
        React.createElement(SendToThreadPicker, {
          entries: right,
          disabled: false,
          getDraft: () => "design",
          onPick: (id) => calls.push(["right", id]),
        }),
      ),
    );
  }
  const view = render(React.createElement(Harness));
  try {
    const leftButton = within(view.getByTestId("left")).getByRole("button");
    const rightButton = within(view.getByTestId("right")).getByRole("button");
    await act(async () => fireEvent.click(leftButton));
    assert.equal(leftButton.getAttribute("aria-expanded"), "true");
    assert.equal(rightButton.getAttribute("aria-expanded"), "false");
    assert.match(view.getByRole("menu").textContent, /Left release topic/);
    assert.doesNotMatch(
      view.getByRole("menu").textContent,
      /Right design topic/,
    );
    assert.deepEqual(calls, []);
    // Losing composer ownership dismisses this instance without publishing.
    await act(async () =>
      view.rerender(React.createElement(Harness, { disabled: true })),
    );
    assert.equal(view.queryByRole("menu"), null);
    assert.equal(leftButton.disabled, true);
    await act(async () => fireEvent.click(rightButton));
    assert.match(view.getByRole("menu").textContent, /Right design topic/);
    assert.doesNotMatch(
      view.getByRole("menu").textContent,
      /Left release topic/,
    );
    await act(async () =>
      fireEvent.click(
        view.getByRole("menuitem", { name: /Right design topic/ }),
      ),
    );
    assert.deepEqual(calls, [["right", "right-root"]]);
    assert.equal(view.queryByRole("menu"), null);
  } finally {
    cleanup();
  }
});

test("nested picker excludes foreign branches and offers explicit root fallback without sending on open or ownership loss", async () => {
  const calls = [];
  const message = (id, parentId, body) => ({
    message: {
      id,
      parentId,
      body,
      author: "Jacob",
      createdAt: 100,
      depth: 0,
      time: "now",
      kind: 9,
    },
    summary: null,
  });
  const props = {
    entries: [
      message("root", null, "Root"),
      message("child", "root", "Receipt branch"),
      message("other", null, "Foreign root"),
      message("foreign", "other", "Receipt foreign"),
    ],
    threadHeadId: "root",
    disabled: false,
    getDraft: () => "receipt",
    onPick: (id) => calls.push(id),
  };
  const view = render(React.createElement(SendToThreadPicker, props));
  try {
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Send to thread…" })),
    );
    assert.match(view.getByRole("menu").textContent, /Receipt branch/);
    assert.doesNotMatch(
      view.getByRole("menu").textContent,
      /Receipt foreign|New message/,
    );
    assert.deepEqual(calls, []);
    await act(async () =>
      view.rerender(
        React.createElement(SendToThreadPicker, { ...props, disabled: true }),
      ),
    );
    assert.equal(view.queryByRole("menu"), null);
    assert.deepEqual(calls, []);
    await act(async () =>
      view.rerender(React.createElement(SendToThreadPicker, props)),
    );
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Send to thread…" })),
    );
    await act(async () =>
      fireEvent.click(
        view.getByRole("menuitem", { name: "Reply to thread root" }),
      ),
    );
    assert.deepEqual(calls, [null]);
  } finally {
    cleanup();
  }
});

test("empty draft can choose an exact scoped destination by search, return focus, and clear or switch account", async () => {
  const calls = [];
  const rows = [
    "A release archive",
    "Other topic",
    "Third topic",
    "Fourth topic",
  ].map((body, index) => ({
    message: {
      id: String(index),
      kind: 9,
      body,
      author: "Paseo",
      createdAt: index + 1,
    },
    summary: null,
  }));
  function Fixture({ owner }) {
    const routing = useComposerThreadDestination([
      "community",
      owner,
      "channel",
      "draft",
    ]);
    const input = React.useRef(null);
    const [draft, setDraft] = React.useState("");
    return React.createElement(
      "form",
      null,
      React.createElement("input", {
        "aria-label": "Draft",
        ref: input,
        value: draft,
        onChange: (event) => setDraft(event.target.value),
      }),
      composerThreadDestinationControl(routing, {
        disabled: false,
        entries: rows,
        focusDraft: () => input.current.focus(),
        getDraft: () => draft,
        hasDraft: Boolean(draft),
        send: (id) => calls.push(id),
      }),
    );
  }
  const view = render(React.createElement(Fixture, { owner: "me" }));
  try {
    const trigger = view.getByRole("button", { name: /Send to thread/ });
    await act(async () => fireEvent.click(trigger));
    const search = view.getByRole("searchbox", { name: "Search threads" });
    assert.equal(document.activeElement, search);
    assert.doesNotMatch(view.getByRole("menu").textContent, /release archive/);
    await act(async () =>
      fireEvent.change(search, { target: { value: "rel arch" } }),
    );
    assert.equal(
      view.getByRole("menu").querySelectorAll("[data-thread-destination]")
        .length,
      1,
    );
    await act(async () => fireEvent.keyDown(search, { key: "ArrowDown" }));
    const result = view.getByRole("menuitem", { name: /A release archive/ });
    assert.equal(document.activeElement, result);
    await act(async () => fireEvent.click(result));
    assert.deepEqual(calls, []);
    assert.equal(
      document.activeElement,
      view.getByRole("textbox", { name: "Draft" }),
    );
    assert.match(
      view.getByTestId("composer-thread-destination").textContent,
      /A release archive/,
    );
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: /Clear destination/ })),
    );
    assert.equal(view.queryByTestId("composer-thread-destination"), null);
    await act(async () => fireEvent.click(trigger));
    await act(async () =>
      fireEvent.click(view.getByRole("menuitem", { name: /Fourth topic/ })),
    );
    await act(async () =>
      view.rerender(React.createElement(Fixture, { owner: "other" })),
    );
    assert.equal(view.queryByTestId("composer-thread-destination"), null);
    assert.deepEqual(calls, []);
  } finally {
    cleanup();
  }
});
