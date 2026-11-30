import * as React from "react";
import type { MainTimelineEntry } from "../lib/threadPanel";
import { rankThreadDestinations } from "../lib/threadRouting";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";

type Props = {
  entries: readonly MainTimelineEntry[];
  threadHeadId?: string;
  disabled: boolean;
  getDraft: () => string;
  choosingBeforeSend?: boolean;
  onPick: (threadId: string | null, title: string) => boolean | undefined;
  focusDraft?: () => void;
};
/** Explicit destination selection; opening and dismissal never publish. */
export function SendToThreadPicker({
  entries,
  threadHeadId,
  disabled,
  getDraft,
  onPick,
  choosingBeforeSend = false,
  focusDraft,
}: Props) {
  const searchRef = React.useRef<HTMLInputElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const restoreDraftFocus = React.useRef(false);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState("");
  const [search, setSearch] = React.useState("");
  const options = React.useMemo(
    () =>
      open
        ? rankThreadDestinations(
            entries,
            draft,
            undefined,
            threadHeadId,
            search,
          )
        : [],
    [open, entries, draft, threadHeadId, search],
  );
  React.useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const fallbackTitle = threadHeadId ? "Thread root" : "New message";
  const pick = (id: string | null, title: string) => {
    if (
      disabled ||
      (id !== null && !options.some((option) => option.id === id))
    )
      return;
    restoreDraftFocus.current = onPick(id, title) === true;
    setOpen(false);
  };
  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(next) => {
        if (next) {
          setDraft(getDraft());
          setSearch("");
          restoreDraftFocus.current = false;
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          data-testid="send-to-thread"
          data-thread-routing-head={threadHeadId}
        >
          Send to thread…
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="top"
        className="w-80 max-w-[calc(100vw-2rem)] p-2"
        aria-label="Send to thread"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          searchRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!restoreDraftFocus.current || !focusDraft) return;
          event.preventDefault();
          focusDraft();
        }}
      >
        <div className="px-2 py-1 text-sm font-medium">
          {choosingBeforeSend ? "Choose a destination" : "Choose where to send"}
        </div>
        <input
          ref={searchRef}
          type="search"
          aria-label="Search threads"
          placeholder="Search loaded threads"
          className="mx-2 my-1 w-[calc(100%_-_1rem)] rounded-md border border-border bg-background px-2 py-1 text-sm focus-visible:ring-2"
          maxLength={160}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" || event.nativeEvent.isComposing)
              return;
            event.preventDefault();
            contentRef.current
              ?.querySelector<HTMLButtonElement>("button")
              ?.focus();
          }}
        />
        <div
          ref={contentRef}
          role="menu"
          aria-label="Thread destinations"
          className="max-h-64 overflow-y-auto"
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
            )
              return;
            event.preventDefault();
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
            );
            const index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : (index +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      buttons.length) %
                    buttons.length;
            buttons[next]?.focus();
          }}
        >
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitem"
              data-thread-destination={option.id}
              onClick={() => pick(option.id, option.title)}
              className="flex w-full flex-col gap-1 rounded-lg p-2 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
            >
              <span className="line-clamp-2 text-sm font-medium">
                {option.title}
              </span>
              <span className="text-xs text-muted-foreground">
                {option.author} · {option.replyCount}{" "}
                {option.replyCount === 1 ? "reply" : "replies"}
              </span>
              <span className="text-xs text-muted-foreground">
                {search.trim() ? null : option.reason}
              </span>
            </button>
          ))}
          {!options.length && (
            <p role="status" className="p-2 text-xs text-muted-foreground">
              {search.trim()
                ? "No matching loaded threads."
                : threadHeadId
                  ? "No subthreads loaded."
                  : "No existing threads loaded."}
            </p>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => pick(null, fallbackTitle)}
            className="mt-1 w-full rounded-lg border-t p-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
          >
            {threadHeadId ? "Reply to thread root" : fallbackTitle}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
