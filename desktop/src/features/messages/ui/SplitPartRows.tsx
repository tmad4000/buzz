import type * as React from "react";

import { canManageMessageForCurrentUser } from "@/features/messages/lib/canManageMessage";
import { splitPartLabel } from "@/features/messages/lib/splitGroups";
import type { TimelineMessage } from "@/features/messages/types";
import { MessageRow } from "./MessageRow";

type SplitPartRowsProps = Omit<
  React.ComponentProps<typeof MessageRow>,
  "message" | "isContinuation" | "isUnread" | "playEntrance"
> & {
  /** Accepted parts 2..N in index order (MainTimelineEntry.splitParts). */
  parts: readonly TimelineMessage[] | undefined;
};

/**
 * Parts 2..N of a split message, rendered right after part 1 as continuation
 * rows, in index order. DOM order is index order, so keyboard and
 * screen-reader traversal follow it too. Parts carry no unread state of their
 * own (they inherit the original's), so no unread prop is forwarded, and this
 * component never marks anything read.
 */
export function SplitPartRows({
  parts,
  currentPubkey,
  profiles,
  onDelete,
  onEdit,
  ...rowProps
}: SplitPartRowsProps) {
  if (!parts || parts.length === 0) return null;
  const first = parts[0].split;
  return (
    <div data-testid="split-group" data-split-original-id={first?.originalId}>
      {parts.map((part) => {
        const canManage = canManageMessageForCurrentUser(
          part,
          currentPubkey,
          profiles,
        );
        return (
          <div
            key={part.renderKey ?? part.id}
            data-testid="split-part"
            data-split-index={part.split?.index}
          >
            {part.split ? (
              // Visible (muted) only when the group has gaps; otherwise it is
              // the screen-reader position cue for this continuation row.
              <p
                data-testid="split-part-label"
                className={
                  part.split.incomplete
                    ? "pl-[3.625rem] text-xs text-muted-foreground"
                    : "sr-only"
                }
              >
                {splitPartLabel(part.split)}
              </p>
            ) : null}
            <MessageRow
              {...rowProps}
              currentPubkey={currentPubkey}
              profiles={profiles}
              message={part}
              isContinuation
              onDelete={canManage ? onDelete : undefined}
              onEdit={canManage ? onEdit : undefined}
            />
          </div>
        );
      })}
    </div>
  );
}
