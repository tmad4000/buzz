import { isVerifiedInboxRelayEvent } from "@/features/home/lib/inboxStatusCards";
import {
  isNeedsYouTextLabel,
  isTextLabelEvent,
  parseTextLabel,
  projectTextLabels,
  type TextLabelTarget,
} from "@/features/messages/lib/textLabels";
import type { RelaySubscriptionFilter } from "@/shared/api/relayClientShared";
import type { FeedItem, RelayEvent } from "@/shared/api/types";
import {
  KIND_FORUM_COMMENT,
  KIND_FORUM_POST,
  KIND_REACTION,
  KIND_STREAM_MESSAGE,
  KIND_STREAM_MESSAGE_V2,
} from "@/shared/constants/kinds";
import { normalizePubkey } from "@/shared/lib/pubkey";

const TARGET_CHUNK = 100;
const TARGET_KINDS = [
  KIND_STREAM_MESSAGE,
  KIND_STREAM_MESSAGE_V2,
  KIND_FORUM_POST,
  KIND_FORUM_COMMENT,
];

function channelOf(tags: readonly string[][]) {
  const h = tags.filter((tag) => tag[0] === "h");
  return h.length === 1 ? (h[0][1] ?? null) : null;
}

/**
 * Inbox rows for "needs your OK" / "blocked"-class labels that a trusted signer
 * put on one of the viewer's OWN messages. No push. The row is the label event
 * itself; its unmarked `e` tag keeps it out of thread-reply unread counting, and
 * nothing here writes read state.
 */
export async function discoverInboxTextLabels({
  channelIds,
  currentPubkey,
  limit,
  bridgeSigners,
  relaySelfPubkey,
  fetchEvents,
  fetchStructural,
  lookupOwners,
}: {
  channelIds: readonly string[];
  currentPubkey: string;
  limit: number;
  bridgeSigners: readonly string[];
  relaySelfPubkey?: string | null;
  fetchEvents: (filter: RelaySubscriptionFilter) => Promise<RelayEvent[]>;
  fetchStructural: (ids: string[]) => Promise<RelayEvent[]>;
  /** Relay-admitted agent ownership for the given signer pubkeys. */
  lookupOwners: (
    pubkeys: string[],
  ) => Promise<ReadonlyMap<string, string | null>>;
}): Promise<{ items: FeedItem[]; capped: boolean }> {
  const viewer = normalizePubkey(currentPubkey);
  const available = new Set(channelIds);
  if (!viewer || available.size === 0) return { items: [], capped: false };
  const fetched = await fetchEvents({
    kinds: [KIND_REACTION],
    "#h": [...available],
    limit,
  });
  const labels = fetched.filter(
    (event) =>
      isTextLabelEvent(event) &&
      available.has(channelOf(event.tags) ?? "") &&
      parseTextLabel(event) !== null &&
      isVerifiedInboxRelayEvent(event),
  );
  if (labels.length === 0)
    return { items: [], capped: fetched.length >= limit };

  const targetIds = [
    ...new Set(labels.map((event) => parseTextLabel(event)?.targetId ?? "")),
  ].filter(Boolean);
  const targetBatches: Promise<RelayEvent[]>[] = [];
  for (let i = 0; i < targetIds.length; i += TARGET_CHUNK) {
    const ids = targetIds.slice(i, i + TARGET_CHUNK);
    targetBatches.push(
      fetchEvents({ ids, kinds: TARGET_KINDS, limit: ids.length }),
    );
  }
  const signers = [
    ...new Set(labels.map((event) => normalizePubkey(event.pubkey))),
  ];
  const [targetEvents, clears, owners] = await Promise.all([
    Promise.all(targetBatches).then((batches) => batches.flat()),
    fetchStructural(labels.map((event) => event.id)),
    lookupOwners(signers),
  ]);

  // Only the viewer's own messages (RAW signer) in an available channel.
  const targets = new Map<string, TextLabelTarget>();
  const targetChannel = new Map<string, string>();
  for (const event of targetEvents) {
    const channel = channelOf(event.tags);
    if (
      !TARGET_KINDS.includes(event.kind) ||
      normalizePubkey(event.pubkey) !== viewer ||
      !channel ||
      !available.has(channel) ||
      !isVerifiedInboxRelayEvent(event)
    )
      continue;
    targets.set(event.id, { authorPubkey: viewer, channelId: channel });
    targetChannel.set(event.id, channel);
  }

  const projected = projectTextLabels(
    [...labels, ...clears.filter(isVerifiedInboxRelayEvent)],
    targets,
    {
      bridgeSigners,
      relaySelfPubkey,
      ownerOf: (pubkey) => owners.get(normalizePubkey(pubkey)),
    },
  );
  const byId = new Map(labels.map((event) => [event.id, event]));
  const items: FeedItem[] = [];
  for (const list of projected.values()) {
    for (const label of list) {
      // A user's own label never pages themselves.
      if (!isNeedsYouTextLabel(label) || label.signerPubkey === viewer)
        continue;
      const event = byId.get(label.id);
      if (!event) continue;
      items.push({
        id: label.id,
        kind: KIND_REACTION,
        pubkey: label.signerPubkey,
        content: label.text,
        createdAt: label.createdAt,
        channelId: targetChannel.get(label.targetId) ?? null,
        channelName: "",
        tags: event.tags,
        category: "needs_action",
      });
    }
  }
  items.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  return { items, capped: fetched.length >= limit };
}
