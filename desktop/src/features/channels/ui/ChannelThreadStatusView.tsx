import { ListFilter } from "lucide-react";
import type * as React from "react";

import { threadStatusSummary } from "@/features/messages/ui/ThreadStatusControl";
import type { OpenThreadGroup } from "@/features/messages/lib/threadStatus";
import type { TimelineMessage } from "@/features/messages/types";
import type { UserProfileLookup } from "@/features/profile/lib/identity";
import { channelChrome } from "@/shared/layout/chromeLayout";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import {
  type ChannelThreadStatusData,
  type ChannelThreadTab,
  setChannelThreadTab,
  useChannelThreadCounts,
  useChannelThreadTab,
} from "./channelThreadStatus";

const GROUP_TITLES: Record<OpenThreadGroup, string> = {
  "needs-you": "Needs you",
  waiting: "Waiting on others",
  "in-progress": "In progress",
};
const STALE_AFTER_SECONDS = 3 * 24 * 60 * 60;

const TAB_VALUES: readonly ChannelThreadTab[] = ["messages", "open", "done"];

/**
 * Messages · Open (n, m need you) · Done as one compact labelled select in the
 * header's existing actions row, so the header never grows a second row.
 */
export function ThreadStatusTabs({
  channelId,
  compact = false,
}: {
  channelId: string;
  /** Use an icon for the thread filter when a side panel narrows the header. */
  compact?: boolean;
}) {
  const tab = useChannelThreadTab(channelId);
  const counts = useChannelThreadCounts(channelId);
  const openLabel = counts?.open
    ? `Open · ${counts.open}${counts.needsYou ? ` (${counts.needsYou} need you)` : ""}`
    : "Open";
  const labels: Record<ChannelThreadTab, string> = {
    messages: "Messages",
    open: openLabel,
    done: "Done",
  };
  return (
    <label
      className={cn(
        "flex shrink-0 items-center gap-2 rounded-lg border border-border bg-background py-1 text-xs",
        compact
          ? "relative size-8 justify-center hover:bg-accent focus-within:ring-2 focus-within:ring-ring"
          : "px-2.5",
      )}
      title={compact ? `Channel threads: ${labels[tab]}` : undefined}
      data-testid="thread-status-tabs"
    >
      {compact ? (
        <ListFilter aria-hidden="true" className="size-4" />
      ) : (
        <span className="text-muted-foreground">Show</span>
      )}
      <select
        aria-label="Channel threads"
        className={cn(
          "min-w-0 bg-transparent font-medium text-foreground focus-visible:outline-2 focus-visible:outline-primary",
          compact
            ? "absolute inset-0 size-full cursor-pointer opacity-0"
            : "max-w-48",
        )}
        data-testid="thread-status-tab-select"
        onChange={(event) => {
          const next = TAB_VALUES.find(
            (value) => value === event.currentTarget.value,
          );
          if (next) setChannelThreadTab(channelId, next);
        }}
        value={tab}
      >
        {TAB_VALUES.map((value) => (
          <option key={value} value={value}>
            {labels[value]}
          </option>
        ))}
      </select>
    </label>
  );
}

function age(since: number, now: number) {
  const seconds = Math.max(0, now - since);
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86_400)}d`;
}

function ThreadRow({
  message,
  since,
  now,
  currentPubkey,
  profiles,
  onOpen,
}: {
  message: TimelineMessage;
  since: number;
  now: number;
  currentPubkey?: string;
  profiles?: UserProfileLookup;
  onOpen: (message: TimelineMessage) => void;
}) {
  const view = message.threadStatus;
  if (!view) return null;
  const title = message.body.split(/\r?\n/, 1)[0]?.trim() || "(no text)";
  const summary = threadStatusSummary(view, currentPubkey, profiles);
  const stale = since > 0 && now - since > STALE_AFTER_SECONDS;
  return (
    <li>
      <button
        aria-label={`${title}. ${message.author}. ${summary}${
          view.conflict ? ", changed concurrently" : ""
        }. Open thread`}
        className="flex w-full min-w-0 items-start gap-3 rounded-lg px-3 py-2 text-left hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-primary"
        data-testid="thread-status-row"
        data-thread-status={view.status}
        onClick={() => onOpen(message)}
        type="button"
      >
        <span aria-hidden className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">
            {title}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {message.author} · {summary}
            {view.conflict ? (
              <span className="text-amber-700 dark:text-amber-400">
                {" "}
                · changed concurrently
              </span>
            ) : null}
          </span>
        </span>
        {since > 0 ? (
          <span
            aria-hidden
            className={cn(
              "shrink-0 text-xs tabular-nums",
              stale
                ? "text-amber-700 dark:text-amber-400"
                : "text-muted-foreground",
            )}
          >
            {age(since, now)}
          </span>
        ) : null}
      </button>
    </li>
  );
}

/**
 * The per-channel Open / Done list (DESIGN §3), shown in place of the
 * timeline. Opening a row opens its thread; nothing here marks anything read.
 */
export function ChannelThreadStatusView({
  tab,
  data,
  currentPubkey,
  profiles,
  onOpen,
}: {
  tab: Exclude<ChannelThreadTab, "messages">;
  data: ChannelThreadStatusData;
  currentPubkey?: string;
  profiles?: UserProfileLookup;
  onOpen: (message: TimelineMessage) => void;
}) {
  const now = Math.floor(Date.now() / 1000);
  let body: React.ReactNode;
  if (data.error) {
    body = (
      <div
        className="flex items-center gap-2 text-sm text-muted-foreground"
        role="alert"
      >
        Couldn't load thread status.
        <Button onClick={data.retry} size="sm" type="button" variant="outline">
          Retry
        </Button>
      </div>
    );
  } else if (tab === "open") {
    const groups = (["needs-you", "waiting", "in-progress"] as const)
      .map((group) => ({
        group,
        rows: data.open.filter((row) => row.group === group),
      }))
      .filter(({ rows }) => rows.length > 0);
    body =
      groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {data.loading
            ? "Loading open threads…"
            : "No open threads in this channel."}
        </p>
      ) : (
        groups.map(({ group, rows }) => (
          <section aria-labelledby={`thread-status-group-${group}`} key={group}>
            <h3
              className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              id={`thread-status-group-${group}`}
            >
              {GROUP_TITLES[group]}{" "}
              <span className="tabular-nums">{rows.length}</span>
            </h3>
            <ul>
              {rows.map((row) => (
                <ThreadRow
                  currentPubkey={currentPubkey}
                  key={row.message.id}
                  message={row.message}
                  now={now}
                  onOpen={onOpen}
                  profiles={profiles}
                  since={row.since}
                />
              ))}
            </ul>
          </section>
        ))
      );
  } else {
    body =
      data.done.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {data.loading ? "Loading…" : "No done or closed threads yet."}
        </p>
      ) : (
        <ul aria-label="Done and closed threads">
          {data.done.map((message) => (
            <ThreadRow
              currentPubkey={currentPubkey}
              key={message.id}
              message={message}
              now={now}
              onOpen={onOpen}
              profiles={profiles}
              since={0}
            />
          ))}
        </ul>
      );
  }
  return (
    <div
      className={cn(
        "min-h-0 w-full flex-1 overflow-y-auto px-4 pb-4",
        channelChrome.timelineScrollerPaddingWithGap,
      )}
      data-testid={`thread-status-view-${tab}`}
    >
      <div className="mx-auto w-full max-w-3xl">{body}</div>
    </div>
  );
}
