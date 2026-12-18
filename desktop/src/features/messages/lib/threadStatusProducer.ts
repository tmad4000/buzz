import {
  buildThreadStatusEvent,
  isThreadStatusEvent,
  ownSameGlyphStatusIds,
  threadStatusTargetId,
  type ThreadStatusState,
  type ThreadStatusView,
} from "./threadStatus";
import type { RelaySubscriptionFilter } from "@/shared/api/relayClientShared";
import type { RelayEvent } from "@/shared/api/types";
import { KIND_DELETION, KIND_REACTION } from "@/shared/constants/kinds";

export type ThreadStatusChange = {
  rootId: string;
  channelId: string;
  state: ThreadStatusState;
  turn: readonly string[];
  reason?: string | null;
};

export type ThreadStatusPublishDeps = {
  sign: (input: {
    kind: number;
    content: string;
    tags: string[][];
    createdAt?: number;
  }) => Promise<RelayEvent>;
  /** Resolves on relay OK true; rejects with the relay message otherwise. */
  publish: (event: RelayEvent) => Promise<unknown>;
  fetch: (filter: RelaySubscriptionFilter) => Promise<RelayEvent[]>;
};

/**
 * Publish one status change on a thread root. `current` is the projection the
 * writer sees; its effective id becomes `buzz:prev-status` (CONTRACT §3.1).
 *
 * Supersede-by-delete (CONTRACT §4): the relay refuses a second active
 * reaction with the same (target, signer, glyph), so the writer's own earlier
 * same-glyph status events are removed first. Never touches read state.
 */
export async function publishThreadStatus(
  change: ThreadStatusChange,
  current: ThreadStatusView | undefined,
  signerPubkey: string,
  deps: ThreadStatusPublishDeps,
  now: () => number = () => Math.floor(Date.now() / 1000),
) {
  // prev is computed BEFORE any supersede delete.
  const unsigned = buildThreadStatusEvent({
    rootId: change.rootId,
    channelId: change.channelId,
    state: change.state,
    prevEventId: current?.effectiveEventId ?? null,
    turn: change.turn,
    reason: change.reason,
  });
  // Latest-wins is by created_at (ties: lowest id), so a change must sort
  // after the event it replaces even when made within the same second.
  const effective = current?.history.find(
    (entry) => entry.id === current.effectiveEventId,
  );
  const createdAt = Math.max(now(), (effective?.createdAt ?? 0) + 1);
  const toSign = { ...unsigned, createdAt };
  await supersede(
    deps,
    ownSameGlyphStatusIds(
      current?.history ?? [],
      signerPubkey,
      unsigned.content,
    ),
    change.channelId,
  );
  try {
    const event = await deps.sign(toSign);
    await deps.publish(event);
    return event;
  } catch (error) {
    if (!isDuplicate(error)) throw error;
  }
  // The relay still holds an active same-glyph event of ours that this view
  // never fetched: supersede our own STATUS events (never a plain reaction)
  // and retry once.
  const mine = await deps.fetch({
    kinds: [KIND_REACTION],
    authors: [signerPubkey.toLowerCase()],
    "#e": [change.rootId],
    limit: 200,
  });
  const stale = mine
    .filter(
      (event) =>
        isThreadStatusEvent(event) &&
        event.content === unsigned.content &&
        threadStatusTargetId(event) === change.rootId,
    )
    .map((event) => event.id);
  if (stale.length === 0)
    throw new Error(
      `You already reacted ${unsigned.content} to this message. Remove that reaction, then set the status again.`,
    );
  await supersede(deps, stale, change.channelId);
  const event = await deps.sign(toSign);
  await deps.publish(event);
  return event;
}

async function supersede(
  deps: ThreadStatusPublishDeps,
  ids: readonly string[],
  channelId: string,
) {
  if (ids.length === 0) return;
  // Names only our own status events; never the root.
  const deletion = await deps.sign({
    kind: KIND_DELETION,
    content: "",
    tags: [...ids.map((id) => ["e", id]), ["h", channelId], ["k", "7"]],
  });
  await deps.publish(deletion);
}

function isDuplicate(error: unknown) {
  return error instanceof Error && error.message.startsWith("duplicate:"); // raw-error-ok: classification only, never shown
}
