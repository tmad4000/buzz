/**
 * Agent vs person default avatars (Jacob, 2026-11-27): an agent's no-picture
 * avatar uses the single `agent-avatar` token, people keep their per-name or
 * accent colour, and agent names carry the AGENT label (non-colour cue).
 * The token values are checked against WCAG contrast in light and dark.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, afterEach, before, test } from "node:test";

import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost",
});

before(() => {
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    window: dom.window,
  });
});

afterEach(async () => {
  const { cleanup } = await import("@testing-library/react");
  cleanup();
});

after(() => dom.window.close());

let React;
let render;
let act;
let within;
let UserAvatar;
let fallbackClass;
let AGENT_FALLBACK_CLASS;
let ProfileAvatar;
let AgentNameLabel;

before(async () => {
  React = (await import("react")).default;
  ({ render, act, within } = await import("@testing-library/react"));
  ({ UserAvatar, fallbackClass, AGENT_FALLBACK_CLASS } = await import(
    "./UserAvatar.tsx"
  ));
  ({ ProfileAvatar } = await import(
    "../../features/profile/ui/ProfileAvatar.tsx"
  ));
  ({ AgentNameLabel } = await import("./AgentNameLabel.tsx"));
});

async function renderInto(element) {
  let result;
  await act(async () => {
    result = render(element);
  });
  return result.container;
}

test("agent fallback uses the agent token, even over accent", () => {
  assert.equal(
    fallbackClass({ agent: true, accent: false, displayName: "Claude" }),
    AGENT_FALLBACK_CLASS,
  );
  assert.equal(
    fallbackClass({ agent: true, accent: true, displayName: "Claude" }),
    AGENT_FALLBACK_CLASS,
  );
});

test("people keep the per-name palette and the accent", () => {
  const person = fallbackClass({
    agent: false,
    accent: false,
    displayName: "Claude",
  });
  assert.notEqual(person, AGENT_FALLBACK_CLASS);
  assert.doesNotMatch(person, /agent-avatar/);
  assert.equal(
    fallbackClass({ agent: false, accent: true, displayName: "Jacob" }),
    "bg-primary text-primary-foreground",
  );
});

test("UserAvatar agent renders a squircle with the agent fill", async () => {
  const container = await renderInto(
    React.createElement(UserAvatar, {
      agent: true,
      avatarUrl: null,
      displayName: "Claude",
      fallbackDelayMs: 0,
      testId: "a",
    }),
  );
  const root = container.querySelector('[data-testid="a"]');
  assert.equal(root.getAttribute("data-avatar-agent"), "true");
  assert.equal(root.getAttribute("data-avatar-shape"), "squircle");
  // A zero delay still shows the fallback from a timer, after render returns.
  const fallback = await within(container).findByTestId("a-fallback");
  assert.match(fallback.className, /\bbg-agent-avatar\b/);
  assert.match(fallback.className, /\btext-agent-avatar-foreground\b/);
  assert.equal(fallback.textContent, "C");
});

test("UserAvatar person keeps a circle without the agent fill", async () => {
  const container = await renderInto(
    React.createElement(UserAvatar, {
      avatarUrl: null,
      displayName: "Jacob",
      fallbackDelayMs: 0,
      testId: "p",
    }),
  );
  const root = container.querySelector('[data-testid="p"]');
  assert.equal(root.hasAttribute("data-avatar-agent"), false);
  assert.equal(root.getAttribute("data-avatar-shape"), "circle");
  // A zero delay still shows the fallback from a timer, after render returns.
  const fallback = await within(container).findByTestId("p-fallback");
  assert.doesNotMatch(fallback.className, /agent-avatar/);
});

test("an explicit shape still wins over the agent default", async () => {
  const container = await renderInto(
    React.createElement(UserAvatar, {
      agent: true,
      avatarUrl: null,
      displayName: "Claude",
      shape: "circle",
      testId: "s",
    }),
  );
  assert.equal(
    container
      .querySelector('[data-testid="s"]')
      .getAttribute("data-avatar-shape"),
    "circle",
  );
});

test("ProfileAvatar agent uses the agent fill; people keep the tint", async () => {
  const agent = await renderInto(
    React.createElement(ProfileAvatar, {
      agent: true,
      avatarUrl: null,
      label: "Claude",
      testId: "pa",
    }),
  );
  const agentFallback = agent.querySelector('[data-testid="pa-fallback"]');
  assert.match(agentFallback.className, /\bbg-agent-avatar\b/);
  assert.match(
    agent.querySelector('[data-testid="pa"]').className,
    /\brounded-squircle\b/,
  );
  const person = await renderInto(
    React.createElement(ProfileAvatar, {
      avatarUrl: null,
      label: "Jacob",
      testId: "pp",
    }),
  );
  const personFallback = person.querySelector('[data-testid="pp-fallback"]');
  assert.match(personFallback.className, /bg-primary\/20/);
  assert.doesNotMatch(personFallback.className, /agent-avatar/);
});

test("ProfileAvatar agent keeps the root backdrop; plain hero gets the fill", async () => {
  const agent = await renderInto(
    React.createElement(ProfileAvatar, {
      agent: true,
      avatarUrl: null,
      label: "Claude",
      testId: "root",
    }),
  );
  // Transparent pictures sit on the root; only the fallback is agent-filled.
  assert.doesNotMatch(
    agent.querySelector('[data-testid="root"]').className,
    /agent-avatar/,
  );
  const hero = await renderInto(
    React.createElement(ProfileAvatar, {
      agent: true,
      avatarUrl: null,
      label: "Claude",
      plain: true,
      testId: "hero",
    }),
  );
  assert.match(
    hero.querySelector('[data-testid="hero-fallback"]').className,
    /\bbg-agent-avatar\b/,
  );
});

test("AgentNameLabel is real text read as Agent", async () => {
  const container = await renderInto(React.createElement(AgentNameLabel));
  const label = container.querySelector('[data-testid="agent-name-label"]');
  assert.equal(label.textContent, "Agent");
  assert.match(label.className, /\buppercase\b/);
});

// --- token contrast -------------------------------------------------------

const css = readFileSync(
  new URL("../styles/globals/theme.css", import.meta.url),
  "utf8",
);

function block(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, selector);
  return css.slice(start, css.indexOf("\n  }\n", start));
}

function hslVar(text, name) {
  const match = text.match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(match, name);
  const [h, s, l] = match[1]
    .trim()
    .split(/\s+/)
    .map((part) => Number.parseFloat(part));
  return hslToRgb(h, s / 100, l / 100);
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

function hex(value) {
  return [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16) / 255);
}

function luminance(rgb) {
  const [r, g, b] = rgb.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("light agent token: letter >= 4.5:1, fill vs surfaces >= 3:1", () => {
  const light = block(":root");
  const fill = hslVar(light, "agent-avatar");
  const letter = hslVar(light, "agent-avatar-foreground");
  assert.ok(contrast(fill, letter) >= 4.5);
  for (const surface of [
    hslVar(light, "background"),
    hex("#ffffff"),
    hex("#f6f8fa"),
  ]) {
    assert.ok(contrast(fill, surface) >= 3);
  }
});

test("dark agent token: letter >= 4.5:1, fill vs surfaces >= 3:1", () => {
  const dark = block(".dark");
  const fill = hslVar(dark, "agent-avatar");
  const letter = hslVar(dark, "agent-avatar-foreground");
  assert.ok(contrast(fill, letter) >= 4.5);
  for (const surface of [
    hslVar(dark, "background"),
    hex("#24292e"),
    hex("#0d1117"),
    hex("#1a1a1a"),
  ]) {
    assert.ok(contrast(fill, surface) >= 3);
  }
});
