import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  HOME_FEED_LIMIT,
  HOME_FEED_REFETCH_INTERVAL_MS,
} from "@/features/home/hooks";
import { useCommunities } from "@/features/communities/useCommunities";
import { discoverInboxActivity } from "@/features/home/lib/inboxStatusDiscovery";
import { discoverInboxTextLabels } from "@/features/home/lib/inboxTextLabels";
import { BRIDGE_STATUS_SIGNER } from "@/features/messages/lib/bridgeStatusCard";
import { useRelaySelfQuery } from "@/features/moderation/hooks";
import { getUsersBatch } from "@/shared/api/tauriProfiles";
import { fetchStructuralAuxForMessages } from "@/features/messages/lib/auxBackfill";
import { relayClient } from "@/shared/api/relayClient";
import { useRelayConnection } from "@/shared/api/useRelayConnection";
import { useFocusedRefetchInterval } from "@/shared/lib/useDocumentVisible";

/** The native Home feed has empty activity buckets; only these views need it. */
export function useInboxStatusCards(
  availableChannelIds: ReadonlySet<string>,
  currentPubkey: string | undefined,
  enabled: boolean,
) {
  const { activeCommunity } = useCommunities();
  const relaySelfPubkey = useRelaySelfQuery(enabled).data ?? null;
  const connection = useRelayConnection({ enabled, degradedAfterMs: 0 });
  const generation = relayClient.getConnectionGeneration();
  const connected =
    connection === "connected" &&
    relayClient.getConnectionState() === "connected";
  const channelIds = React.useMemo(
    () => (enabled ? [...availableChannelIds].sort() : []),
    [availableChannelIds, enabled],
  );
  const canLoad =
    enabled &&
    Boolean(activeCommunity) &&
    Boolean(currentPubkey) &&
    channelIds.length > 0;
  const refetchInterval = useFocusedRefetchInterval(
    canLoad && connected ? HOME_FEED_REFETCH_INTERVAL_MS : false,
  );
  const query = useQuery({
    queryKey: [
      "inbox-status-snapshots",
      activeCommunity?.relayUrl,
      generation,
      currentPubkey,
      channelIds,
      relaySelfPubkey,
    ],
    enabled: canLoad && connected,
    refetchInterval,
    refetchOnWindowFocus: false,
    staleTime: HOME_FEED_REFETCH_INTERVAL_MS,
    retry: false,
    queryFn: async () => {
      const fetchEvents = (
        filter: Parameters<typeof relayClient.fetchEvents>[0],
      ) => relayClient.fetchEvents(filter);
      const fetchStructural = (ids: string[]) =>
        fetchStructuralAuxForMessages("", ids);
      const [result, labels] = await Promise.all([
        discoverInboxActivity({
          channelIds,
          currentPubkey: currentPubkey ?? "",
          limit: HOME_FEED_LIMIT,
          fetchEvents,
          fetchStructural,
        }),
        discoverInboxTextLabels({
          channelIds,
          currentPubkey: currentPubkey ?? "",
          limit: HOME_FEED_LIMIT,
          bridgeSigners: [BRIDGE_STATUS_SIGNER],
          relaySelfPubkey,
          fetchEvents,
          fetchStructural,
          // Owner lookup failure fails closed: owned-agent labels don't page.
          lookupOwners: async (pubkeys) => {
            const { profiles } = await getUsersBatch(pubkeys).catch(() => ({
              profiles: {} as Awaited<
                ReturnType<typeof getUsersBatch>
              >["profiles"],
            }));
            return new Map(
              Object.entries(profiles).map(([pubkey, profile]) => [
                pubkey.toLowerCase(),
                profile.ownerPubkey ?? null,
              ]),
            );
          },
        }),
      ]);
      if (relayClient.getConnectionGeneration() !== generation) {
        throw new Error("Inbox relay session changed during discovery");
      }
      return {
        ...result,
        needsAction: labels.items,
        labelsCapped: labels.capped,
      };
    },
  });
  const coverage = !enabled
    ? "confirmed"
    : !currentPubkey || !activeCommunity || !connected || query.isError
      ? "unavailable"
      : query.isFetching || (canLoad && !query.data)
        ? "syncing"
        : "confirmed";
  return {
    // A refused refresh may reflect lost channel access. Hide cached results
    // while still showing the incomplete coverage state for the loaded feed.
    data: canLoad && connected && !query.isError ? query.data : undefined,
    coverage,
  } as const;
}
