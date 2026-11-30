export type ReplyReadMode = "explicit" | "after-seen";
type ReplyReadModeScope = {
  communityId?: string | null;
  pubkey?: string;
  relayUrl?: string;
};

/** Treat missing or unrecognized device preferences as explicit read. */
export function parseReplyReadMode(value: unknown): ReplyReadMode {
  return value === "after-seen" ? value : "explicit";
}

/** Consent is local to the device, selected community, identity and relay. */
export function replyReadModeKey({
  communityId,
  pubkey,
  relayUrl,
}: ReplyReadModeScope) {
  if (
    !communityId?.trim() ||
    !pubkey ||
    !/^[0-9a-f]{64}$/.test(pubkey) ||
    !relayUrl ||
    relayUrl !== relayUrl.trim()
  )
    return null;
  try {
    const relay = new URL(relayUrl);
    if (
      (relay.protocol !== "ws:" && relay.protocol !== "wss:") ||
      relay.username ||
      relay.password
    )
      return null;
  } catch {
    return null;
  }
  return `buzz-read-mode.v1:${JSON.stringify([communityId, pubkey, relayUrl])}`;
}
