import * as React from "react";
import type { ReplyReadMode } from "@/features/channels/readState/replyReadState";
import { buildFlatThreadEntries } from "../lib/flatThreadView";
import type { MainTimelineEntry, ThreadPanelIndex } from "../lib/threadPanel";
import type { TimelineMessage } from "../types";
import type { EarlierReplyRun } from "./sidebarOpeningPolicy";
import { useFlatThreadView } from "./ThreadOrderSetting";

type Projection = {
  entries: MainTimelineEntry[];
  runs: ReadonlyMap<string, EarlierReplyRun>;
  openStarts: ReadonlyMap<string, EarlierReplyRun>;
};
const NO_RUNS: ReadonlyMap<string, EarlierReplyRun> = new Map();

/**
 * Rows a deliberate reveal may acknowledge. A remembered flat view also shows
 * replies in branches the reader never opened, so opening the thread covers only
 * what the nested view would have shown. Seen-based reading covers every row.
 */
export function useDeliberateRows(
  flat: boolean,
  readMode: ReplyReadMode,
  nested: readonly MainTimelineEntry[],
  rows: TimelineMessage[],
): TimelineMessage[] {
  const key = nested.map(({ message }) => message.id).join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: key represents the nested rows, not their transient array identity.
  return React.useMemo(() => {
    if (!flat || readMode !== "explicit") return rows;
    const shown = new Set(nested.map(({ message }) => message.id));
    return rows.filter(({ id }) => shown.has(id));
  }, [flat, readMode, key, rows]);
}

/** One thread panel's flat projection; nested is passed through unchanged. */
export function useFlatThreadPanel({
  enabled,
  currentPubkey,
  channelId,
  root,
  index,
  nested,
}: {
  enabled: boolean;
  currentPubkey: string | undefined;
  channelId: string | null;
  root: string | null;
  index: ThreadPanelIndex;
  nested: Projection;
}) {
  const view = useFlatThreadView(currentPubkey, channelId, root);
  const flat = enabled && view.flat;
  const entries = React.useMemo(
    () => (flat ? buildFlatThreadEntries(index, root) : []),
    [flat, index, root],
  );
  return {
    flat,
    setFlat: view.setFlat,
    runProjection: flat
      ? { entries, runs: NO_RUNS, openStarts: NO_RUNS }
      : nested,
  };
}
