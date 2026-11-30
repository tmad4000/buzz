import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { relayClient } from "@/shared/api/relayClient";
import { signRelayEvent } from "@/shared/api/tauri";
import { useFocusedRefetchInterval } from "@/shared/lib/useDocumentVisible";
import { useNow } from "@/shared/lib/useNow";
import { getCachedRelayOrigin } from "@/shared/lib/mediaUrl";
import { useRelayOrigin } from "@/shared/lib/useRelayOrigin";
import {
  BRIDGE_PUBKEY,
  CHANNEL_DELIVERY_KIND,
  type DeliveryMode,
  isDeliveryRelay,
  deliveryRequestTemplate,
  deliveryView,
  JACOB_PUBKEY,
  requestDTag,
  selectDeliveryRequest,
  selectDeliveryState,
  STATE_D_TAG,
} from "./model";

export function useChannelDelivery(
  channelId: string | undefined,
  currentPubkey: string | undefined,
) {
  const origin = useRelayOrigin();
  const client = useQueryClient();
  const now = Math.floor(useNow(15_000) / 1000);
  const enabled = Boolean(
    channelId &&
      currentPubkey === JACOB_PUBKEY &&
      isDeliveryRelay(origin),
  );
  const queryKey = ["channel-delivery", origin, currentPubkey, channelId];
  const { data, dataUpdatedAt } = useQuery({
    queryKey,
    enabled,
    queryFn: async () => {
      if (!channelId) throw new Error("Missing channel");
      const at = Math.floor(Date.now() / 1000);
      const [states, requests] = await Promise.all([
        relayClient.fetchEvents({
          kinds: [CHANNEL_DELIVERY_KIND],
          authors: [BRIDGE_PUBKEY],
          "#d": [STATE_D_TAG],
          limit: 2,
        }),
        relayClient.fetchEvents({
          kinds: [CHANNEL_DELIVERY_KIND],
          authors: [JACOB_PUBKEY],
          "#d": [requestDTag(channelId)],
          limit: 2,
        }),
      ]);
      return {
        state: selectDeliveryState(states, at),
        request: selectDeliveryRequest(requests, channelId, at),
      };
    },
    staleTime: 10_000,
    refetchInterval: useFocusedRefetchInterval(20_000),
    retry: 1,
  });
  const scope = React.useRef({ channelId, currentPubkey, enabled });
  scope.current = { channelId, currentPubkey, enabled };
  const lastCreated = React.useRef(0);
  const [busy, setBusy] = React.useState(false);

  const request = React.useCallback(
    async (mode: DeliveryMode) => {
      if (!channelId || !enabled)
        throw new Error("Delivery control unavailable");
      const current = () =>
        scope.current.enabled &&
        scope.current.channelId === channelId &&
        scope.current.currentPubkey === currentPubkey &&
        isDeliveryRelay(getCachedRelayOrigin());
      setBusy(true);
      try {
        // Two quick changes must not tie on the replaceable head.
        const createdAt = Math.max(
          Math.floor(Date.now() / 1000),
          (data?.request?.at ?? 0) + 1,
          lastCreated.current + 1,
        );
        lastCreated.current = createdAt;
        const event = await signRelayEvent(
          deliveryRequestTemplate(channelId, mode, createdAt),
        );
        if (event.pubkey !== JACOB_PUBKEY || !current())
          throw new Error("Identity or channel changed; nothing was sent");
        await relayClient.publishEvent(
          event,
          "Timed out sending the delivery change.",
          "The delivery change was not sent.",
          current,
        );
      } finally {
        setBusy(false);
        // Relay acceptance is not confirmation; only re-read signed state.
        await client.invalidateQueries({ queryKey: ["channel-delivery"] });
      }
    },
    [channelId, client, currentPubkey, data?.request?.at, enabled],
  );
  return {
    view:
      enabled && channelId && data
        ? deliveryView(
            data.state,
            data.request,
            channelId,
            now,
            Math.floor(dataUpdatedAt / 1000),
          )
        : ({ kind: "hidden" } as const),
    busy,
    request,
  };
}
