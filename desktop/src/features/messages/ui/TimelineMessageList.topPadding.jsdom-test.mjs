import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import { channelChrome } from "../../../shared/layout/chromeLayout.ts";
import { HUDDLE_TRANSCRIPT_ROOT_STYLE } from "../../channels/ui/ChannelPane.helpers.ts";

// The main timeline scroller sits under the overlaid channel header chrome,
// whose height ChannelScreen measures into --buzz-channel-content-top-padding.
// Beside the Threads rail and a thread pane (~1280px) the header wraps to
// about 190px. If the scroller's top padding ignores that measurement, the top
// rows are scrollable "into view" yet covered by the header (msg4208 e2e
// flake). This executes the real VList className from source and resolves its
// padding with the CSS variables the app writes; it models the CSS only and
// does not claim browser hit tests.
const source = ts.createSourceFile(
  "TimelineMessageList.tsx",
  readFileSync(new URL("./TimelineMessageList.tsx", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);

function vlistClassTokens() {
  let attr;
  const visit = (node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      node.tagName.getText(source) === "VList"
    ) {
      for (const prop of node.attributes.properties) {
        if (
          ts.isJsxAttribute(prop) &&
          prop.name.getText(source) === "className"
        )
          attr = prop.initializer;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(attr, "VList className not found");
  const parts = [];
  const collect = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      parts.push(node.text);
    } else if (
      ts.isPropertyAccessExpression(node) &&
      node.expression.getText(source) === "channelChrome"
    ) {
      parts.push(channelChrome[node.name.text]);
    } else {
      ts.forEachChild(node, collect);
    }
  };
  collect(attr);
  return parts.join(" ").split(/\s+/).filter(Boolean);
}

function topPaddingExpression() {
  const tokens = vlistClassTokens().filter((t) => /^pt-/.test(t));
  assert.equal(tokens.length, 1, `one pt- class expected: ${tokens}`);
  const token = tokens[0];
  if (token.startsWith("pt-[")) return token.slice(4, -1).replaceAll("_", " ");
  const shorthand = /^pt-\((--[\w-]+)(?:,(.+))?\)$/.exec(token);
  assert.ok(shorthand, `unsupported padding class ${token}`);
  return `var(${shorthand[1]}${shorthand[2] ? `,${shorthand[2]}` : ""})`;
}

/** Resolves var()/max()/px/rem against custom properties set on `el`. */
function resolvePx(expression, el) {
  const read = (name) => el.style.getPropertyValue(name).trim();
  let expr = expression;
  const varPattern = /var\((--[\w-]+),([^()]*)\)/;
  while (varPattern.test(expr)) {
    expr = expr.replace(
      varPattern,
      (_, name, fallback) => read(name) || fallback,
    );
  }
  const toPx = (value) => {
    const m = /^(-?[\d.]+)(px|rem)$/.exec(value.trim());
    assert.ok(m, `unsupported length ${value}`);
    return Number(m[1]) * (m[2] === "rem" ? 16 : 1);
  };
  const max = /^max\((.*)\)$/.exec(expr.trim());
  if (max) return Math.max(...max[1].split(",").map(toPx));
  return toPx(expr);
}

function insetWith(vars) {
  const inset = document.createElement("main");
  for (const [name, value] of Object.entries(vars))
    inset.style.setProperty(name, value);
  return inset;
}

test("timeline top padding clears a header wrapped beside the rail and a thread pane", () => {
  // ChannelScreen's useMeasuredCssVariable writes the chrome height in px.
  const inset = insetWith({ "--buzz-channel-content-top-padding": "190px" });
  assert.ok(
    resolvePx(topPaddingExpression(), inset) >= 190,
    `padding ${resolvePx(topPaddingExpression(), inset)}px leaves the wrapped header over the first rows`,
  );
});

test("timeline top padding clears the default unmeasured channel header", () => {
  const inset = insetWith({});
  assert.ok(resolvePx(topPaddingExpression(), inset) >= 5.75 * 16);
});

test("huddle transcripts keep their own thin top padding", () => {
  const inset = insetWith(HUDDLE_TRANSCRIPT_ROOT_STYLE);
  assert.equal(resolvePx(topPaddingExpression(), inset), 4);
});
