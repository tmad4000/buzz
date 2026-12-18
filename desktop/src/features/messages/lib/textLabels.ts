import type { RelayEvent } from "@/shared/api/types";
import { KIND_DELETION, KIND_REACTION } from "@/shared/constants/kinds";
import { normalizePubkey } from "@/shared/lib/pubkey";

/**
 * Text labels on messages (SPEC-TEXT-LABELS / REPORT-MESSAGE-STANDARD Part 3).
 *
 * Wire (SPEC-TEXT-LABELS "AUTHORITATIVE WIRE"): kind 7 whose content is the
 * label text, tagged `["buzz:label", "1", <code>, <severity>]`, exactly one `e`
 * (target), exactly one `h` (channel), optional `buzz:label-reason` and
 * `buzz:label-action`. Old clients degrade to a plain reaction pill.
 *
 * Trust comes from the RAW `event.pubkey` only, never actor/p tags. Labels from
 * any other signer are ignored. A label is cleared only by a same-signer kind 5
 * naming the exact label id. Pure projection: no store, fetch or read writes.
 */
export const TEXT_LABEL_TAG = "buzz:label";
const TEXT_LABEL_VERSION = "1";
const CODE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
export const TEXT_LABEL_REASON_TAG = "buzz:label-reason";
const TEXT_LABEL_MAX_REASON_CHARS = 200;
/** Existing relay cap for reaction content. Longer content is not a label. */
export const TEXT_LABEL_MAX_WIRE_CHARS = 64;
/** Display truncation; the full text stays in the accessible name and tooltip. */
export const TEXT_LABEL_DISPLAY_CHARS = 40;
export const TEXT_LABEL_MAX_CHIPS = 3;

const EVENT_ID = /^[0-9a-f]{64}$/;
// Control (Cc) and format (Cf) characters: bidi overrides, zero-width marks,
// soft hyphen, BOM. Replaced with spaces before rendering.
// ZWNJ/ZWJ stay: they join emoji sequences and are not bidi controls.
const UNSAFE_CHARS = /(?![\u200c\u200d])[\p{Cc}\p{Cf}]/gu;

/** Allowlisted next-action ids; the client decides what each does. */
const TEXT_LABEL_ACTIONS = new Set([
  "open_thread",
  "retry",
  "approve",
  "open_agent",
  "open_settings",
]);
export const TEXT_LABEL_ACTION_TAG = "buzz:label-action";

export type TextLabelSeverity = "info" | "warning" | "error" | "blocked";
export type TextLabelSignerRole = "author" | "agent" | "bridge" | "system";

export type TimelineTextLabel = {
  /** Label event id (exact-id clear target). */
  id: string;
  targetId: string;
  signerPubkey: string;
  signerRole: TextLabelSignerRole;
  text: string;
  /** Catalogue code, e.g. "agent.needs_ok". */
  code: string;
  severity: TextLabelSeverity;
  /** Optional reason (tooltip only), sanitized, <= 200 chars. */
  reason: string | null;
  /** Allowlisted action id, or null. Never a URL or command. */
  action: string | null;
  createdAt: number;
};

export type TextLabelTrust = {
  /** Configured bridge identities for this community; never display data. */
  bridgeSigners: readonly string[];
  /** Active relay identity from NIP-11 `self`; absent fails closed. */
  relaySelfPubkey?: string | null;
  /** Relay-admitted ownership: agent pubkey → owner pubkey. */
  ownerOf: (agentPubkey: string) => string | null | undefined;
};

function tagsNamed(tags: readonly string[][], name: string) {
  return tags.filter((tag) => tag[0] === name);
}

export function getTextLabelTag(tags: readonly string[][]) {
  return tags.find((tag) => tag[0] === TEXT_LABEL_TAG);
}

/** True for any kind 7 that carries the label tag, trusted or not. */
export function isTextLabelEvent(event: Pick<RelayEvent, "kind" | "tags">) {
  return (
    event.kind === KIND_REACTION && getTextLabelTag(event.tags) !== undefined
  );
}

/** One line, no control/bidi characters. Returns null when nothing is left. */
export function sanitizeTextLabel(content: string): string | null {
  const text = content.replace(UNSAFE_CHARS, " ").replace(/\s+/g, " ").trim();
  return text ? text : null;
}

export function truncateTextLabel(text: string) {
  const chars = [...text];
  return chars.length > TEXT_LABEL_DISPLAY_CHARS
    ? `${chars
        .slice(0, TEXT_LABEL_DISPLAY_CHARS - 1)
        .join("")
        .trimEnd()}…`
    : text;
}

const SEVERITIES = new Set<TextLabelSeverity>([
  "info",
  "warning",
  "error",
  "blocked",
]);

/** "Needs your OK" / "blocked"-class labels: they create an Inbox item for the author. */
export function isNeedsYouTextLabel(
  label: Pick<TimelineTextLabel, "severity" | "action">,
) {
  return label.severity === "blocked" || label.action === "approve";
}

/** Parse a label envelope. Does NOT decide trust; see `projectTextLabels`. */
export function parseTextLabel(
  event: RelayEvent,
): Omit<TimelineTextLabel, "signerRole"> | null {
  if (event.kind !== KIND_REACTION) return null;
  const labelTags = tagsNamed(event.tags, TEXT_LABEL_TAG);
  const [, version, code, severity] = labelTags[0] ?? [];
  if (
    labelTags.length !== 1 ||
    version !== TEXT_LABEL_VERSION ||
    !CODE.test(code ?? "") ||
    code.length > 64 ||
    !SEVERITIES.has(severity as TextLabelSeverity)
  )
    return null;
  const targets = tagsNamed(event.tags, "e");
  if (targets.length !== 1 || !EVENT_ID.test(targets[0][1] ?? "")) return null;
  if (tagsNamed(event.tags, "h").length !== 1) return null;
  if ([...event.content].length > TEXT_LABEL_MAX_WIRE_CHARS) return null;
  const text = sanitizeTextLabel(event.content);
  if (!text || !Number.isSafeInteger(event.created_at)) return null;
  // Symbol/emoji-only content would read as a status reaction, not a label.
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  const actionTags = tagsNamed(event.tags, TEXT_LABEL_ACTION_TAG);
  const action =
    actionTags.length === 1 && TEXT_LABEL_ACTIONS.has(actionTags[0][1] ?? "")
      ? actionTags[0][1]
      : null;
  const reasonTags = tagsNamed(event.tags, TEXT_LABEL_REASON_TAG);
  const rawReason = reasonTags.length === 1 ? (reasonTags[0][1] ?? "") : "";
  const reason =
    [...rawReason].length <= TEXT_LABEL_MAX_REASON_CHARS
      ? sanitizeTextLabel(rawReason)
      : null;
  return {
    id: event.id,
    targetId: targets[0][1],
    signerPubkey: normalizePubkey(event.pubkey),
    text,
    code,
    severity: severity as TextLabelSeverity,
    reason,
    action,
    createdAt: event.created_at,
  };
}

/** Which trusted role a raw signer holds for a message by `authorPubkey`, or null. */
export function textLabelSignerRole(
  signerPubkey: string,
  authorPubkey: string,
  trust: TextLabelTrust,
): TextLabelSignerRole | null {
  const signer = normalizePubkey(signerPubkey);
  const author = normalizePubkey(authorPubkey);
  if (!signer) return null;
  if (signer === author) return "author";
  const owner = trust.ownerOf(signer);
  if (owner && normalizePubkey(owner) === author) return "agent";
  if (trust.bridgeSigners.some((key) => normalizePubkey(key) === signer))
    return "bridge";
  const relaySelf = trust.relaySelfPubkey
    ? normalizePubkey(trust.relaySelfPubkey)
    : "";
  if (relaySelf && signer === relaySelf) return "system";
  return null;
}

/**
 * Code namespaces allowed per signer role (captain decision 2026-12-11). A
 * label outside its signer's namespaces is ignored, the same as untrusted.
 */
export function isTextLabelCodeAllowed(
  role: TextLabelSignerRole,
  code: string,
) {
  const namespace = code.slice(0, code.indexOf("."));
  switch (role) {
    case "bridge":
      return ["bridge", "reply", "agent"].includes(namespace);
    case "agent":
      return ["agent", "reply"].includes(namespace);
    case "system":
      return ["relay", "system"].includes(namespace);
    case "author":
      return !["relay", "system"].includes(namespace);
  }
}

export type TextLabelTarget = {
  /** Displayed author (relay-authenticated delegation already resolved). */
  authorPubkey: string;
  /** The target's `h` channel id, when tagged. */
  channelId: string | null;
};

/**
 * Project trusted labels per target id. Latest per signer wins (ties go to the
 * smallest id). A same-signer exact-id kind 5 clears; clears are monotonic, and
 * a cleared latest label does not resurrect an older one it superseded.
 */
export function projectTextLabels(
  events: readonly RelayEvent[],
  targets: ReadonlyMap<string, TextLabelTarget>,
  trust: TextLabelTrust,
): Map<string, TimelineTextLabel[]> {
  const clearedBy = new Map<string, Set<string>>();
  for (const event of events) {
    if (event.kind !== KIND_DELETION) continue;
    const signer = normalizePubkey(event.pubkey);
    for (const tag of tagsNamed(event.tags, "e")) {
      if (!EVENT_ID.test(tag[1] ?? "")) continue;
      const signers = clearedBy.get(tag[1]) ?? new Set();
      signers.add(signer);
      clearedBy.set(tag[1], signers);
    }
  }

  const latest = new Map<string, TimelineTextLabel>();
  for (const event of events) {
    const parsed = parseTextLabel(event);
    if (!parsed) continue;
    const target = targets.get(parsed.targetId);
    if (!target) continue;
    const channel = tagsNamed(event.tags, "h")[0]?.[1];
    if (target.channelId !== null && channel !== target.channelId) continue;
    const signerRole = textLabelSignerRole(
      parsed.signerPubkey,
      target.authorPubkey,
      trust,
    );
    if (!signerRole || !isTextLabelCodeAllowed(signerRole, parsed.code))
      continue;
    const key = `${parsed.targetId}:${parsed.signerPubkey}`;
    const previous = latest.get(key);
    if (
      previous &&
      (previous.createdAt > parsed.createdAt ||
        (previous.createdAt === parsed.createdAt && previous.id <= parsed.id))
    )
      continue;
    latest.set(key, { ...parsed, signerRole });
  }

  const byTarget = new Map<string, TimelineTextLabel[]>();
  for (const label of latest.values()) {
    if (clearedBy.get(label.id)?.has(label.signerPubkey)) continue;
    const list = byTarget.get(label.targetId) ?? [];
    list.push(label);
    byTarget.set(label.targetId, list);
  }
  for (const list of byTarget.values()) {
    list.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  return byTarget;
}

export function textLabelsEqual(
  a: readonly TimelineTextLabel[] | undefined,
  b: readonly TimelineTextLabel[] | undefined,
) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((label, index) => label.id === b[index].id);
}
