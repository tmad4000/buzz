import { buildQuickLine, type Destination, type QuickContext } from "./model";
import type { Channel } from "@/shared/api/types";
import type { ForwardAudiences } from "@/features/forward-agent/audience";
export type DestinationReference = {
  destination: Destination;
  channelId: string;
  signerPubkey: string;
  memberPubkeys: readonly string[];
  visibility: "private" | "open";
  rootId?: string;
};
/** References must come from the established bridge/channel source, never UI text. */
export function resolveDestination(
  reference: DestinationReference | null,
  signer: string | undefined,
  channels: readonly Channel[],
) {
  if (!reference || !signer || signer !== reference.signerPubkey) return null;
  const candidates = channels.filter(
    (channel) => channel.id === reference.channelId,
  );
  if (candidates.length !== 1) return null;
  const channel = candidates[0];
  if (
    !channel.isMember ||
    channel.archivedAt ||
    channel.channelType === "forum" ||
    channel.visibility !== reference.visibility
  )
    return null;
  if (reference.visibility === "private") {
    const actual = new Set(channel.memberPubkeys);
    if (
      actual.size !== reference.memberPubkeys.length ||
      reference.memberPubkeys.some((key) => !actual.has(key))
    )
      return null;
  }
  return channel;
}
export function canShareSource(
  source: Channel | undefined,
  target: Channel | null,
) {
  if (!source || !target) return false;
  if (source.id === target.id) return true;
  // Unknown/extra recipients never gain a private source excerpt by default.
  // A different audience requires the existing explicit forwarding consent.
  // QuickLine has no such consent flow, so omit those source details entirely.
  return (
    source.visibility === "private" &&
    target.visibility === "private" &&
    target.memberPubkeys.length > 0 &&
    new Set(source.memberPubkeys).size === source.memberPubkeys.length &&
    new Set(target.memberPubkeys).size === target.memberPubkeys.length &&
    source.memberPubkeys.length === target.memberPubkeys.length &&
    target.memberPubkeys.every((key) => source.memberPubkeys.includes(key))
  );
}
export type QuickLineSubmission = {
  text: string;
  context: QuickContext | null;
};

/** Fresh native-scoped audiences, not route config or renderer membership claims. */
export async function prepareQuickLineDelivery(
  reference: DestinationReference,
  signer: string,
  sourceChannelId: string | null,
  submission: QuickLineSubmission,
  stillCurrent: () => boolean,
  readAudiences: (source: string, target: string) => Promise<ForwardAudiences>,
) {
  if (!stillCurrent()) throw new Error("QuickLine scope changed.");
  if (reference.rootId && !/^[0-9a-f]{64}$/.test(reference.rootId))
    throw new Error("Invalid native thread root.");
  const audiences = await readAudiences(
    sourceChannelId ?? reference.channelId,
    reference.channelId,
  );
  if (!stillCurrent()) throw new Error("QuickLine scope changed.");
  const target = resolveDestination(reference, signer, [
    audiences.target.channel,
  ]);
  if (!target || audiences.source.channel.id !== (sourceChannelId ?? target.id))
    throw new Error("Destination audience changed or is unavailable.");
  return {
    target,
    content: buildQuickLine(
      submission.text,
      submission.context,
      Boolean(
        sourceChannelId && canShareSource(audiences.source.channel, target),
      ),
    ),
    // Quoted source IDs never become native ancestry or routing inputs.
    parentEventId: reference.rootId ?? null,
    threadHeadId: reference.rootId ?? null,
  };
}
export type SendSnapshot = {
  communityId: string;
  signer: string;
  destination: Destination;
  channelId: string;
  content: string;
};
/** One attempt, no automatic retries; uncertain publication must be reconciled in the thread. */
export async function deliverQuickLine(
  snapshot: SendSnapshot,
  currentScope: () => string,
  publish: () => Promise<{ id: string }>,
) {
  const scope = JSON.stringify([snapshot.communityId, snapshot.signer]);
  if (currentScope() !== scope)
    throw new Error("QuickLine scope changed before sending.");
  const event = await publish();
  if (!/^[0-9a-f]{64}$/.test(event.id))
    throw new Error("Publication was not confirmed with an event ID.");
  return event;
}
