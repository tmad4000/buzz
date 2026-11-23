import * as React from "react";
import {
  normalizeInlineReplyMessage,
  type MainTimelineEntry,
  type ThreadPanelIndex,
} from "../lib/threadPanel";
import {
  threadForkLayout,
  type ThreadForkPlacement,
} from "../lib/threadTreeLayout";

const FLAT: ReadonlyMap<string, ThreadForkPlacement> = new Map();

/**
 * Visual levels for a thread, and its rows at those levels. Computed from every
 * loaded reply, so collapsing or windowing never moves a row sideways. Row order,
 * disclosure and read logic keep using the real parent tree.
 */
export function useThreadForkLayout(
  index: ThreadPanelIndex,
  headId: string | null,
  cap: number,
  entries: MainTimelineEntry[],
  flat = false,
) {
  const placements = React.useMemo(
    () =>
      flat ? FLAT : threadForkLayout(index.messageById.values(), headId, cap),
    [flat, index, headId, cap],
  );
  const rows = React.useMemo(
    () =>
      flat
        ? entries
        : entries.map((entry) => ({
            ...entry,
            message: normalizeInlineReplyMessage(
              entry.message,
              (placements.get(entry.message.id)?.level ?? 0) + 1,
            ),
          })),
    [flat, entries, placements],
  );
  return { placements, rows };
}
