import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  compareToAllowlist,
  scanRawErrorSites,
  total,
} from "./raw-error-ui-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const allowlistPath = path.join(__dirname, "raw-error-ui-allowlist.json");

const current = scanRawErrorSites(projectRoot);
const allowlist = JSON.parse(fs.readFileSync(allowlistPath, "utf8"));

if (process.argv.includes("--write")) {
  // Only ever lowers: a file above its allowance keeps failing.
  const next = {};
  for (const [file, count] of Object.entries(current)) {
    const allowed = allowlist[file] ?? 0;
    if (allowed > 0) next[file] = Math.min(count, allowed);
  }
  fs.writeFileSync(allowlistPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`raw-error allowlist: ${total(allowlist)} -> ${total(next)}`);
}

const problems = compareToAllowlist(
  current,
  JSON.parse(fs.readFileSync(allowlistPath, "utf8")),
);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`raw-error UI ratchet: ${total(current)} allowlisted sites.`);
