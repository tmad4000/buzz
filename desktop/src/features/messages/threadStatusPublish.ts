import {
  publishThreadStatus as publishWith,
  type ThreadStatusChange,
  type ThreadStatusPublishDeps,
} from "@/features/messages/lib/threadStatusProducer";
import type { ThreadStatusView } from "@/features/messages/lib/threadStatus";
import { relayClient } from "@/shared/api/relayClient";
import { signRelayEvent } from "@/shared/api/tauri";

export type { ThreadStatusChange };

const relayDeps: ThreadStatusPublishDeps = {
  sign: signRelayEvent,
  publish: (event) =>
    relayClient.publishEvent(
      event,
      "Timed out while setting the thread status.",
      "Couldn't set the thread status.",
    ),
  fetch: (filter) => relayClient.fetchEvents(filter),
};

/** Publish a thread status change through the live relay session. */
export function publishThreadStatus(
  change: ThreadStatusChange,
  current: ThreadStatusView | undefined,
  signerPubkey: string,
) {
  return publishWith(change, current, signerPubkey, relayDeps);
}
