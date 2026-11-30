import type { DestinationReference } from "./delivery";
import type { Destination } from "./model";
import { P2_CHANNEL } from "@/features/channel-delivery/model";
// Public source identities: existing bridge subscription.mjs/listener.py.
// No name matching, route creation, root session RPC or renderer-supplied recipient.
// Jacob's ask (C14) names Paseo P2. P2 has the same Jacob+bridge roster as the
// DM ad66b837 this line first pinned; send time still re-checks the roster.
export const PASEO_REFERENCE: DestinationReference = {
  destination: "paseo",
  channelId: P2_CHANNEL,
  signerPubkey:
    "3eb6491e9fecd5e2c0221f76b79685a1478b591bf90ea155f5352ebe12672e1f",
  memberPubkeys: [
    "3eb6491e9fecd5e2c0221f76b79685a1478b591bf90ea155f5352ebe12672e1f",
    "38ba46f41d56ff5c71cfbfb856d00b209e6216a218260d2a30c4f1b712bdd1cb",
  ],
  visibility: "private",
};
// Exact existing channel_routes.json routing entry. Neither this entry nor
// these source pins attest to current audience membership: send-time scoped
// native details and complete rosters must still validate the destination.
export const FEEDBACK_ROUTING_CANDIDATE = {
  channelId: "4ac4f8a9-83e0-4418-beb2-00a88f691c3d",
  agentId: "d3caa262-cdcd-454d-9d42-0cd05ac69156",
  sourceSHA256:
    "f5e49eda3304843a93f8a2841d63a2a55298962cc502619516dcc4f5b53ddefb",
} as const;
// Feedback's signer/audience binding is still open, so the host offers only
// Paseo P2 for now. Add "feedback" here once that binding is settled.
export const QUICK_LINE_OFFERED: readonly Destination[] = ["paseo"];
export const FEEDBACK_REFERENCE: DestinationReference = {
  ...PASEO_REFERENCE,
  destination: "feedback",
  channelId: FEEDBACK_ROUTING_CANDIDATE.channelId,
};
export const BRIDGE_RELAY_HTTP = "https://jprojects.communities.buzz.xyz";
export const BRIDGE_RELAY_WS = "wss://jprojects.communities.buzz.xyz";
