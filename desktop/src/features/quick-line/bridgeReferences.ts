import type { DestinationReference } from "./delivery";
import type { Destination } from "./model";
import {
  BRIDGE_PUBKEY,
  isDefaultDeliveryChannel,
  isDeliveryRelay,
  JACOB_PUBKEY,
} from "@/features/channel-delivery/model";

// No channel ids, relay hosts or agent ids in this public source: like the
// 11.4 channel-delivery model, the Paseo P2 target and the bridge relay are
// recognised by hash among the user's own loaded channels and relay. Jacob's
// ask (C14) names Paseo P2; its Jacob+bridge roster is still re-checked from a
// complete scoped read at send time.
export const PASEO_REFERENCE: DestinationReference = {
  destination: "paseo",
  isChannel: isDefaultDeliveryChannel,
  signerPubkey: JACOB_PUBKEY,
  memberPubkeys: [JACOB_PUBKEY, BRIDGE_PUBKEY],
  visibility: "private",
};
// Feedback's signer/audience binding is still open, so it has no reference
// and the host offers only Paseo P2. Add it here once that binding is settled.
export const FEEDBACK_REFERENCE: DestinationReference | null = null;
export const QUICK_LINE_OFFERED: readonly Destination[] = ["paseo"];

/** The relay's https origin, so ws and https forms of one relay compare equal. */
function httpsOrigin(url: string | null | undefined) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "wss:") parsed.protocol = "https:";
    if (parsed.protocol === "ws:") parsed.protocol = "http:";
    return parsed.origin;
  } catch {
    return null;
  }
}
export function isBridgeRelay(url: string | null | undefined) {
  return isDeliveryRelay(httpsOrigin(url));
}
