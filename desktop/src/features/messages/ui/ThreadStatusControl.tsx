import { CircleDashed } from "lucide-react";
import * as React from "react";

import {
  THREAD_STATUS_HOTKEYS,
  THREAD_STATUS_LABELS,
  type ThreadStatusEntry,
  type ThreadStatusState,
  type ThreadStatusView,
} from "@/features/messages/lib/threadStatus";
import { BRIDGE_STATUS_SIGNER } from "@/features/messages/lib/bridgeStatusCard";
import type { ThreadStatusActions } from "@/features/messages/ui/useThreadStatusActions";
import {
  resolveUserLabel,
  type UserProfileLookup,
} from "@/features/profile/lib/identity";
import { cn } from "@/shared/lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

const MENU_STATES: ThreadStatusState[] = [
  "open",
  "in-progress",
  "done",
  "closed",
  "none",
];
const SHORTCUT_BY_STATE = Object.fromEntries(
  Object.entries(THREAD_STATUS_HOTKEYS).map(([key, state]) => [
    state,
    key.toUpperCase(),
  ]),
) as Partial<Record<ThreadStatusState, string>>;

const DOT: Record<ThreadStatusState, string> = {
  open: "bg-blue-500",
  "in-progress": "bg-amber-500",
  done: "bg-emerald-500",
  closed: "bg-muted-foreground",
  none: "bg-transparent border border-muted-foreground",
};
const HISTORY_LIMIT = 5;

function nameList(
  pubkeys: readonly string[],
  currentPubkey: string | undefined,
  profiles: UserProfileLookup | undefined,
) {
  const names = pubkeys.map((pubkey) =>
    // CONTRACT §6.2: the bridge as turn reads "Paseo agent".
    pubkey === BRIDGE_STATUS_SIGNER
      ? "Paseo agent"
      : resolveUserLabel({ pubkey, currentPubkey, profiles }),
  );
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** "Open · waiting on Nora", "In progress · You", "Paseo · sol is working on it". */
export function threadStatusSummary(
  view: Pick<ThreadStatusView, "status" | "turn"> & { agent?: string | null },
  currentPubkey: string | undefined,
  profiles: UserProfileLookup | undefined,
) {
  const label = THREAD_STATUS_LABELS[view.status];
  if (view.status === "in-progress" && view.agent)
    return `${label} · Paseo · ${view.agent} is working on it`;
  if (view.turn.length === 0) return label;
  const who = nameList(view.turn, currentPubkey, profiles);
  return view.status === "open"
    ? `${label} · waiting on ${who}`
    : `${label} · ${who}`;
}

function historyLine(
  entry: ThreadStatusEntry,
  currentPubkey: string | undefined,
  profiles: UserProfileLookup | undefined,
) {
  const by =
    entry.pubkey === BRIDGE_STATUS_SIGNER
      ? "Paseo agent"
      : resolveUserLabel({ pubkey: entry.pubkey, currentPubkey, profiles });
  const when = new Date(entry.createdAt * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${by} set ${THREAD_STATUS_LABELS[entry.status]}${
    entry.superseded ? " (replaced)" : entry.conflict ? " (concurrent)" : ""
  } · ${when}${entry.reason ? ` · ${entry.reason}` : ""}`;
}

/**
 * Thread status pill on a root plus its set-status menu (DESIGN §3). Roots
 * with no status show only a hover/focus "Set status" affordance when the
 * viewer can write. Showing or setting status never marks anything read.
 */
export function ThreadStatusControl({
  view,
  actions,
  currentPubkey,
  profiles,
}: {
  view: ThreadStatusView | undefined;
  actions: ThreadStatusActions | null;
  currentPubkey?: string;
  profiles?: UserProfileLookup;
}) {
  const [menuOpen, setMenuOpen] = React.useState(false);
  const status = view?.status ?? "none";
  const conflict = Boolean(view?.conflict);
  const shown = status !== "none" || conflict;
  if (!shown && !actions) return null;

  const summary = view
    ? threadStatusSummary(view, currentPubkey, profiles)
    : THREAD_STATUS_LABELS.none;
  const accessibleName = shown
    ? `Thread status: ${summary}${conflict ? ", changed concurrently" : ""}`
    : "Set thread status";
  const pill = (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden
        className={cn("h-2 w-2 shrink-0 rounded-full", DOT[status])}
      />
      <span className="truncate font-medium text-foreground">{summary}</span>
      {conflict ? (
        <span className="shrink-0 text-amber-700 dark:text-amber-400">
          · changed concurrently
        </span>
      ) : null}
    </span>
  );
  const pillClass = cn(
    "inline-flex h-6 max-w-[28rem] items-center rounded-full border px-2 text-xs leading-none",
    conflict
      ? "border-amber-500/60 bg-amber-500/10"
      : "border-border/70 bg-muted/40",
  );

  if (!actions) {
    return (
      <div className="mt-1 flex" data-testid="thread-status">
        <span
          aria-label={accessibleName}
          className={pillClass}
          data-thread-status={status}
          role="img"
        >
          {pill}
        </span>
      </div>
    );
  }

  const history = (view?.history ?? []).slice(-HISTORY_LIMIT).reverse();
  return (
    <div
      className={cn(
        "flex items-center gap-2",
        // Untracked roots: the affordance takes no layout space (no row
        // height added to every root); it appears on row hover/focus.
        shown ? "mt-1" : "absolute bottom-1 right-2 z-10",
      )}
      data-testid="thread-status"
    >
      <DropdownMenu onOpenChange={setMenuOpen} open={menuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            aria-label={accessibleName}
            className={cn(
              shown
                ? pillClass
                : "inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-muted group-hover/message:opacity-100 group-focus-within/message:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100",
              "focus-visible:outline-2 focus-visible:outline-primary",
            )}
            data-testid="thread-status-trigger"
            data-thread-status={status}
            type="button"
          >
            {shown ? (
              pill
            ) : (
              <>
                <CircleDashed aria-hidden className="h-3 w-3" />
                <span aria-hidden>Set status</span>
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-72"
          data-testid="thread-status-menu"
          onKeyDown={(event) => {
            if (actions.handleHotkey(event)) setMenuOpen(false);
          }}
        >
          <DropdownMenuLabel>Thread status</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={status}
            onValueChange={(value) =>
              actions.setStatus(value as ThreadStatusState)
            }
          >
            {MENU_STATES.map((state) => (
              <DropdownMenuRadioItem
                data-testid={`thread-status-option-${state}`}
                key={state}
                value={state}
              >
                {THREAD_STATUS_LABELS[state]}
                {SHORTCUT_BY_STATE[state] ? (
                  <DropdownMenuShortcut>
                    {SHORTCUT_BY_STATE[state]}
                  </DropdownMenuShortcut>
                ) : null}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {history.length > 0 ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                History
              </DropdownMenuLabel>
              <ol
                role="presentation"
                className="px-2 pb-1 text-xs text-muted-foreground"
                data-testid="thread-status-history"
              >
                {history.map((entry) => (
                  <li
                    role="presentation"
                    className={cn(
                      "py-0.5",
                      entry.superseded
                        ? "line-through opacity-70"
                        : entry.conflict &&
                            "text-amber-700 dark:text-amber-400",
                    )}
                    key={entry.id}
                  >
                    {historyLine(entry, currentPubkey, profiles)}
                  </li>
                ))}
              </ol>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {actions.pending ? (
        <span className="text-xs text-muted-foreground" role="status">
          Saving…
        </span>
      ) : null}
      {actions.error ? (
        <span className="text-xs text-destructive" role="alert">
          {actions.error}
        </span>
      ) : null}
    </div>
  );
}
