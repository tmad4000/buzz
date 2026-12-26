import type { TimelineTextLabel } from "@/features/messages/lib/textLabels";
import type { ThreadStatusView } from "@/features/messages/lib/threadStatus";

export type TimelineReaction = {
  emoji: string;
  /** Custom (image) emoji URL from the reaction's NIP-30 `emoji` tag, if any. */
  emojiUrl?: string;
  count: number;
  reactedByCurrentUser?: boolean;
  users: Array<{
    pubkey: string;
    displayName: string;
    avatarUrl: string | null;
  }>;
};

export type TimelineMessage = {
  id: string;
  /** Stable local key used to avoid remounting optimistic rows on send ack. */
  renderKey?: string;
  localSendSequence?: number;
  localSendIntent?: import("@/shared/api/types").LocalSendIntent;
  createdAt: number;
  pubkey?: string;
  /**
   * Raw signer pubkey (`event.pubkey`), normalized to lowercase hex.
   * Distinct from `pubkey`, which may be a delegated author on an event signed
   * by the active relay. Use this field for checks that require the process or
   * user that cryptographically signed the event.
   */
  signerPubkey?: string;
  /** Raw signer of the authorized body edit, when one is applied. */
  editSignerPubkey?: string;
  /** Preverified event metadata for the currently projected body, never display labels. */
  bodyRevision?: { eventId: string; createdAt: number };
  author: string;
  /** True when the displayed author is known to be an agent. */
  isAgent?: boolean;
  /** Verified owner pubkey for an agent author, when available. */
  ownerPubkey?: string | null;
  /** Viewer-relative owner label (for example, "you" or "baxen"). */
  ownerLabel?: string | null;
  avatarUrl?: string | null;
  role?: string;
  /** For bot messages, the display name of the persona this bot was created from. */
  personaDisplayName?: string;
  /** For bot messages, the respond-to mode (who can interact with this bot). */
  respondTo?: "owner-only" | "allowlist" | "anyone";
  time: string;
  body: string;
  parentId?: string | null;
  rootId?: string | null;
  depth: number;
  accent?: boolean;
  pending?: boolean;
  edited?: boolean;
  highlighted?: boolean;
  kind?: number;
  tags?: string[][];
  reactions?: TimelineReaction[];
  /** Set only on an accepted `buzz-split` part rendered inside its group. */
  split?: import("./lib/splitGroups").SplitPartInfo;
  /** Trusted text labels (latest per signer), never reaction pills. */
  textLabels?: TimelineTextLabel[];
  /** Projected thread status on a root (thread-status CONTRACT §3). */
  threadStatus?: ThreadStatusView;
};
