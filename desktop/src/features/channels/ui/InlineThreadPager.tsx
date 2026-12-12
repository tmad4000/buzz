import * as React from "react";
import type { ThreadPanelIndex } from "@/features/messages/lib/threadPanel";
import {
  loadExpandAll,
  saveExpandAll,
} from "@/features/messages/lib/inlineExpandAll";
import {
  hiddenRepliesLabel,
  loadingRepliesLabel,
  showAllRepliesLabel,
  type ReplyTotal,
} from "@/features/messages/lib/inlineReplyCount";

type PagedQuery = {
  data?: { pages: unknown[] };
  hasNextPage: boolean;
  isFetching: boolean;
  isError: boolean;
  fetchNextPage: () => Promise<unknown>;
};

/**
 * "Show all" for an inline thread: remembered for the session, pages load one
 * after another in the background until the relay has no more, and Collapse
 * stops further pages. Every branch with replies opens except the ones the
 * reader closes while expanded; saved branch preferences are left untouched.
 */
export function useInlineExpandAll(
  storageKey: string,
  query: PagedQuery,
  index: ThreadPanelIndex,
) {
  const [all, setAll] = React.useState(() => loadExpandAll(storageKey));
  const [closed, setClosed] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  // A fast page can land without an intermediate "fetching" render, leaving
  // every other dependency unchanged: the page count re-arms the next fetch.
  const pages = query.data?.pages.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: pages re-arms the loop after each landed page.
  React.useEffect(() => {
    if (all && hasNextPage && !isFetching && !isError) void fetchNextPage();
  }, [all, pages, hasNextPage, isFetching, isError, fetchNextPage]);
  const open = React.useMemo(
    () =>
      all
        ? new Set(
            [...index.descendantStatsByMessageId]
              .filter(
                ([id, stats]) => stats.descendantCount > 0 && !closed.has(id),
              )
              .map(([id]) => id),
          )
        : null,
    [all, closed, index],
  );
  const set = (next: boolean) => {
    saveExpandAll(storageKey, next);
    setAll(next);
    setClosed(new Set());
  };
  const toggleBranch = (id: string) =>
    setClosed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return { all, open, set, toggleBranch };
}

export function InlineThreadPager({
  all,
  total,
  hidden,
  loaded,
  loading,
  author,
  onOpenThread,
  onToggleAll,
}: {
  all: boolean;
  total: ReplyTotal;
  hidden: ReplyTotal;
  loaded: number;
  loading: boolean;
  author: string;
  onOpenThread: () => void;
  onToggleAll: () => void;
}) {
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const hiddenText = hiddenRepliesLabel(hidden);
  const showAll = showAllRepliesLabel(total);
  return (
    // A focused pager control counts as reading, so the timeline holds the
    // visible replies in place instead of following the bottom as rows load.
    <div
      className="mx-3 my-2 flex flex-wrap items-center gap-x-4 gap-y-1"
      data-holds-reading-position=""
    >
      <button
        type="button"
        className="text-sm font-medium text-primary hover:underline"
        onClick={onOpenThread}
      >
        Open full thread
      </button>
      {all ? null : (
        <span
          className="text-sm text-muted-foreground"
          data-testid="inline-thread-hidden-count"
        >
          {hiddenText}
        </span>
      )}
      {/* One element for both states, so focus stays put across the toggle. */}
      <button
        type="button"
        className="text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={all}
        aria-label={
          all
            ? `Collapse replies to ${author} back to the preview`
            : `${showAll} to ${author}, ${hiddenText}`
        }
        data-testid="inline-thread-expand-all"
        ref={toggleRef}
        onClick={() => {
          // WebKit doesn't focus buttons on pointer clicks; reading needs it.
          toggleRef.current?.focus({ preventScroll: true });
          onToggleAll();
          // Collapse removes the rows above: keep the focused control in view.
          if (all)
            requestAnimationFrame(() =>
              toggleRef.current?.scrollIntoView({ block: "nearest" }),
            );
        }}
      >
        {all ? "Collapse" : showAll}
      </button>
      {all && loading ? (
        <span
          role="status"
          className="text-sm text-muted-foreground"
          data-testid="inline-thread-load-progress"
        >
          {loadingRepliesLabel(loaded, total)}
        </span>
      ) : null}
    </div>
  );
}
