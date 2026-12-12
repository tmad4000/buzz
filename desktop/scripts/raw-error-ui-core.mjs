import fs from "node:fs";
import path from "node:path";

/**
 * Raw-error ratchet (REPORT-MESSAGE-STANDARD §2.6.1).
 *
 * Counts expressions that turn a thrown value into display text
 * (`String(error)`, `error.message`, `query.error.message`,
 * `error.toString()`, `${error}`) in desktop source. Existing sites live in
 * `raw-error-ui-allowlist.json` as per-file counts (line numbers drift; counts
 * don't). A file may never exceed its count and a new file may not add any,
 * so the total only goes down. When a file improves, its count must be
 * lowered in the same change (run with `--write`).
 *
 * User-facing failures go through `@/shared/messages` (`toUserMessage`),
 * which keeps raw text in a copyable Details only. A line that needs raw text
 * for classification or logging, never display, may say so with a trailing
 * `// raw-error-ok: <why>` comment.
 */
export const RAW_ERROR_PATTERNS = [
  /\bString\(\s*(?:error|err|e|cause|reason|caught)\s*\)/g,
  /(?<!\.)\b(?:error|err|e|cause|caught)\??\.message\b/g,
  /\(\s*(?:error|err|e|cause|caught) as Error\s*\)\.message\b/g,
  /\.error\.message\b/g,
  /\b(?:error|err|e|cause|caught)\.toString\(\)/g,
  /\$\{\s*(?:error|err|e|cause|caught)\s*\}/g,
];

const EXEMPT_DIRS = ["src/shared/messages/", "src/testing/"];
const TEST_FILE = /\.(?:test|jsdom-test)\.m?[jt]sx?$|\.test-support\.mjs$/;

export function countRawErrorSites(source) {
  let count = 0;
  for (const line of source.split("\n")) {
    if (line.includes("raw-error-ok")) continue;
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
    for (const pattern of RAW_ERROR_PATTERNS) {
      pattern.lastIndex = 0;
      count += line.match(pattern)?.length ?? 0;
    }
  }
  return count;
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(?:ts|tsx)$/.test(entry.name) && !TEST_FILE.test(entry.name))
      out.push(full);
  }
  return out;
}

/** Current per-file counts under `<projectRoot>/src`, sorted by path. */
export function scanRawErrorSites(projectRoot) {
  const counts = {};
  for (const file of walk(path.join(projectRoot, "src"), [])) {
    const rel = path.relative(projectRoot, file).split(path.sep).join("/");
    if (EXEMPT_DIRS.some((dir) => rel.startsWith(dir))) continue;
    const count = countRawErrorSites(fs.readFileSync(file, "utf8"));
    if (count > 0) counts[rel] = count;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/** Problems comparing current counts to the allowlist (empty = pass). */
export function compareToAllowlist(current, allowlist) {
  const problems = [];
  for (const [file, count] of Object.entries(current)) {
    const allowed = allowlist[file] ?? 0;
    if (count > allowed)
      problems.push(
        `${file}: ${count} raw-error display sites, allowlist ${allowed}. Use toUserMessage()/toastError() from @/shared/messages instead.`,
      );
  }
  for (const [file, allowed] of Object.entries(allowlist)) {
    const count = current[file] ?? 0;
    if (count < allowed)
      problems.push(
        `${file}: ${count} sites, allowlist still says ${allowed}. Lower it (node scripts/check-raw-error-ui.mjs --write) so the ratchet holds.`,
      );
  }
  return problems;
}

export function total(counts) {
  return Object.values(counts).reduce((sum, value) => sum + value, 0);
}
