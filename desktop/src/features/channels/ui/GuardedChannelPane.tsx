import type * as React from "react";

import { ThreadStatusWritableContext } from "@/features/messages/ui/useThreadStatusActions";
import { ChannelPane } from "./ChannelScreenLazyViews";

export function GuardedChannelPane(
  props: React.ComponentProps<typeof ChannelPane>,
) {
  // Only channel members' status events are trusted (thread-status CONTRACT §2).
  const writable = Boolean(
    props.activeChannel?.isMember && !props.activeChannel.archivedAt,
  );
  return (
    <ThreadStatusWritableContext.Provider value={writable}>
      <ChannelPane {...props} />
    </ThreadStatusWritableContext.Provider>
  );
}
