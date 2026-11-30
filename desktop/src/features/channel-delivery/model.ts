import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { verifyEvent } from "nostr-tools/pure";
import type { RelayEvent } from "@/shared/api/types";

/**
 * Wire v1. Jacob signs a request; the bridge verifies it, applies it and signs
 * one state document. A request, a relay OK or a cached value never proves the
 * bridge's mode. See docs/fork/channel-delivery-v1.md.
 */
export const CHANNEL_DELIVERY_KIND = 30078;
export const STATE_D_TAG = "paseo-channel-delivery-state-v1";
const REQUEST_PREFIX = "paseo-channel-delivery-request-v1:";
const DEFAULT_CHANNEL_KEY =
  "7c262db53c5c035d74eca55cc1b40bdda24a5aaba1692723a8abe1733e5c261a";
const DELIVERY_ORIGIN_HASH =
  "18256b0693cc0e2e6e556775fb47f4bf475d7fa898b85504f476218e57daf040";

/** Whether a channel is the one known to be bridged by default (P2), by hash. */
export function isDefaultDeliveryChannel(channelId: string): boolean {
  return UUID.test(channelId) && channelKey(channelId) === DEFAULT_CHANNEL_KEY;
}

export function isDeliveryRelay(origin: string | null | undefined): boolean {
  return Boolean(
    origin && bytesToHex(sha256(utf8ToBytes(origin))) === DELIVERY_ORIGIN_HASH,
  );
}
export const JACOB_PUBKEY =
  "3eb6491e9fecd5e2c0221f76b79685a1478b591bf90ea155f5352ebe12672e1f";
export const BRIDGE_PUBKEY =
  "38ba46f41d56ff5c71cfbfb856d00b209e6216a218260d2a30c4f1b712bdd1cb";
/** The bridge re-signs its state at least every 10 minutes. */
export const STATE_FRESH_SECONDS = 20 * 60;
/** A reading older than this is not shown as current. */
export const READ_FRESH_SECONDS = 2 * 60;
/** A poll normally confirms within about two minutes. */
export const REQUEST_WAIT_SECONDS = 5 * 60;

export type DeliveryMode = "steer" | "queue";
export const DELIVERY_MODES: readonly DeliveryMode[] = ["steer", "queue"];
export const DELIVERY_LABEL: Record<DeliveryMode, string> = {
  steer: "Steer now",
  queue: "Queue",
};
const isMode = (v: unknown): v is DeliveryMode =>
  v === "steer" || v === "queue";
const HEX = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).sort().join() === [...keys].sort().join();
const time = (v: unknown): v is number =>
  Number.isSafeInteger(v) && Number(v) >= 0;

/** Keeps private channel ids out of community-readable coordinates. */
export function channelKey(channelId: string): string {
  if (!UUID.test(channelId)) throw new Error("Channel id required");
  return bytesToHex(
    sha256(utf8ToBytes(`paseo-channel-delivery-v1:${channelId}`)),
  );
}
export const requestDTag = (channelId: string) =>
  REQUEST_PREFIX + channelKey(channelId);

export type DeliveryEntry = {
  mode: DeliveryMode;
  changeable: boolean;
  request: { id: string; at: number; outcome: "applied" | "rejected" } | null;
};
export type DeliveryState = {
  at: number;
  entries: ReadonlyMap<string, DeliveryEntry>;
};
export type DeliveryRequest = { id: string; at: number; mode: DeliveryMode };

function newest(
  events: RelayEvent[],
  author: string,
  dTag: string,
  now: number,
): RelayEvent | undefined {
  return events
    .filter(
      (e) =>
        e.pubkey === author &&
        e.kind === CHANNEL_DELIVERY_KIND &&
        time(e.created_at) &&
        e.created_at <= now + 60 &&
        e.tags.length === 1 &&
        e.tags[0].length === 2 &&
        e.tags[0][0] === "d" &&
        e.tags[0][1] === dTag &&
        authentic(e),
    )
    .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0];
}
function authentic(e: RelayEvent): boolean {
  try {
    // A fresh plain object: never trust a cached verification flag.
    return verifyEvent({
      id: e.id,
      pubkey: e.pubkey,
      kind: e.kind,
      created_at: e.created_at,
      tags: e.tags,
      content: e.content,
      sig: e.sig,
    });
  } catch {
    return false;
  }
}

/** The newest authentic document decides; a malformed one means unknown. */
export function selectDeliveryState(
  events: RelayEvent[],
  now: number,
): DeliveryState | null {
  const event = newest(events, BRIDGE_PUBKEY, STATE_D_TAG, now);
  if (!event || event.content.length > 24_576) return null;
  try {
    const c: unknown = JSON.parse(event.content);
    if (
      !record(c) ||
      !exact(c, ["v", "at", "channels"]) ||
      c.v !== 1 ||
      c.at !== event.created_at ||
      !Array.isArray(c.channels) ||
      c.channels.length > 64
    )
      return null;
    const entries = new Map<string, DeliveryEntry>();
    for (const row of c.channels) {
      if (
        !record(row) ||
        !exact(row, ["key", "mode", "changeable", "request"]) ||
        typeof row.key !== "string" ||
        !HEX.test(row.key) ||
        entries.has(row.key) ||
        !isMode(row.mode) ||
        typeof row.changeable !== "boolean"
      )
        return null;
      const r = row.request;
      if (
        r !== null &&
        !(
          record(r) &&
          exact(r, ["id", "at", "outcome"]) &&
          typeof r.id === "string" &&
          HEX.test(r.id) &&
          time(r.at) &&
          (r.outcome === "applied" || r.outcome === "rejected")
        )
      )
        return null;
      entries.set(row.key, row as unknown as DeliveryEntry);
    }
    return { at: event.created_at, entries };
  } catch {
    return null;
  }
}

export function selectDeliveryRequest(
  events: RelayEvent[],
  channelId: string,
  now: number,
): DeliveryRequest | null {
  const event = newest(events, JACOB_PUBKEY, requestDTag(channelId), now);
  if (!event || event.content.length > 256) return null;
  try {
    const c: unknown = JSON.parse(event.content);
    return record(c) && exact(c, ["v", "mode"]) && c.v === 1 && isMode(c.mode)
      ? { id: event.id, at: event.created_at, mode: c.mode }
      : null;
  } catch {
    return null;
  }
}

export function deliveryRequestTemplate(
  channelId: string,
  mode: DeliveryMode,
  createdAt: number,
) {
  return {
    kind: CHANNEL_DELIVERY_KIND,
    createdAt,
    tags: [["d", requestDTag(channelId)]],
    content: JSON.stringify({ v: 1, mode }),
  };
}

export type DeliveryView =
  | { kind: "hidden" }
  | { kind: "unknown" }
  | {
      kind: "confirmed" | "stale" | "pending" | "unconfirmed" | "rejected";
      mode: DeliveryMode;
      changeable: boolean;
      at: number;
      requested?: DeliveryMode;
    };

/** What may be shown. `mode` is always what the bridge last signed. */
export function deliveryView(
  state: DeliveryState | null,
  request: DeliveryRequest | null,
  channelId: string,
  now: number,
  readAt: number,
): DeliveryView {
  // Only P2 is known to be bridged without the bridge saying so.
  if (!state)
    return isDefaultDeliveryChannel(channelId)
      ? { kind: "unknown" }
      : { kind: "hidden" };
  const entry = state.entries.get(channelKey(channelId));
  if (!entry) return { kind: "hidden" };
  const base = {
    mode: entry.mode,
    changeable: entry.changeable,
    at: state.at,
  };
  // An old signature, or an old reading of a possibly replaced one.
  if (
    now - state.at > STATE_FRESH_SECONDS ||
    now - readAt > READ_FRESH_SECONDS
  ) {
    return request && !answers(entry, request)
      ? { ...base, kind: "unconfirmed", requested: request.mode }
      : { ...base, kind: "stale" };
  }
  if (request && !answers(entry, request))
    return {
      ...base,
      kind: now - request.at > REQUEST_WAIT_SECONDS ? "unconfirmed" : "pending",
      requested: request.mode,
    };
  if (
    request &&
    entry.request?.id === request.id &&
    entry.request.outcome === "rejected"
  )
    return { ...base, kind: "rejected", requested: request.mode };
  return { ...base, kind: "confirmed" };
}
/** Processed means exactly this request, or a strictly later one. */
function answers(entry: DeliveryEntry, request: DeliveryRequest) {
  return (
    entry.request !== null &&
    (entry.request.id === request.id || entry.request.at > request.at)
  );
}
