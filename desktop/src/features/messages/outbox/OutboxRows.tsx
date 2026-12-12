import { useDeviceOffline } from "@/shared/api/offlineConnection";
import { OutboxEditor, prepareOutboxEditor } from "./OutboxEditor";
import * as React from "react";
import { UserMessageDetails } from "@/shared/messages/UserMessageNotice";
import { toastError } from "@/shared/messages/toastUserMessage";
import { OutboxContext } from "./OutboxProvider";
import { deleteOutbox, outboxProgress, retryOutbox } from "./runtime";
import { outboxErrorMessage } from "./sendStatus";
import type { OutboxRecord } from "./types";

/** How long an accepted or removed line fades before its slot is dropped. */
export const OUTBOX_ROW_EXIT_MS = 160;

/**
 * What the composer footer shows for one pending send.
 *
 * - `hidden`: accepted by the relay with nothing left to report.
 * - `slim`: one quiet line while the send is in progress or will retry.
 * - `card`: the full message with its reason and actions, because the user
 *   must decide something (refused, delivery uncertain, or being edited).
 */
export function outboxRowPresentation(
  row: OutboxRecord,
): "hidden" | "slim" | "card" {
  if (row.state === "editing") return "card";
  // Accepted rows only linger for agent wakes; surface them only on trouble.
  if (row.accepted) return row.error ? "slim" : "hidden";
  if (row.state === "failed") return "card";
  // An automatic re-confirmation keeps the card instead of flickering it.
  if (row.deliveryUncertain && (row.state !== "sending" || row.error))
    return "card";
  return "slim";
}

/** The single truthful status phrase for a pending send. */
export function outboxRowLabel(row: OutboxRecord, offline: boolean): string {
  if (row.accepted) return "Sent · Agent start pending";
  if (row.state === "editing") return "Editing · not sent";
  if (row.state === "failed")
    return row.deliveryUncertain ? "Delivery not confirmed" : "Not sent";
  if (row.state === "sending") return "Sending…";
  if (row.error)
    return row.deliveryUncertain
      ? "Delivery not confirmed · will retry"
      : "Not sent yet · will retry";
  return offline ? "Will send when online" : "Waiting to send…";
}

function firstLine(row: OutboxRecord): string {
  const line = row.message.content
    .split("\n")
    .map((part) => part.trim())
    .find(Boolean);
  if (line) return line;
  return row.attachments.map((attachment) => attachment.name).join(", ");
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function UploadRing({
  percentage,
  size,
}: {
  percentage: number;
  size: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      role="progressbar"
      aria-label="Uploading attachments"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percentage}
      className="shrink-0"
    >
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="none"
        stroke="currentColor"
        opacity="0.2"
        strokeWidth="2"
      />
      <circle
        cx="10"
        cy="10"
        r="8"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        pathLength="100"
        strokeDasharray={`${percentage} 100`}
        transform="rotate(-90 10 10)"
      />
    </svg>
  );
}

function PendingMessage({
  row,
  leaving = false,
  expanded = false,
  setExpanded = () => {},
}: {
  row: OutboxRecord;
  leaving?: boolean;
  /** Owned by the list so it can size itself for an open card. */
  expanded?: boolean;
  setExpanded?: (open: boolean) => void;
}) {
  const offline = useDeviceOffline();
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const articleRef = React.useRef<HTMLElement>(null);
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  // Set only by the user's own actions on this row; never by a later
  // presentation change, so a background update cannot take focus.
  const restoreFocus = React.useRef(false);
  const run = async (action: () => Promise<void>) => {
    restoreFocus.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toastError(error, { area: "generic" });
    } finally {
      setBusy(false);
    }
  };
  const presentation = outboxRowPresentation(row);
  const forced = editing || presentation === "card";
  const card = !leaving && (forced || expanded);
  const label = outboxRowLabel(row, offline);
  const explained = row.error ? outboxErrorMessage(row.error) : undefined;
  const reason = explained && `${explained.reason} ${explained.next}`;
  const uploading = row.state === "sending" && row.attachments.length > 0;
  const percentage = Math.round(outboxProgress(row.id) * 100);
  const line = firstLine(row) || "Message";

  // Switching between the line and the card replaces the control the user
  // just activated. Keep their focus on this row instead of the document.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on each presentation switch
  React.useLayoutEffect(() => {
    const article = articleRef.current;
    if (!article || !restoreFocus.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      // Focus already landed somewhere real; this request is spent unless it
      // is still inside the row (e.g. on a control disabled while busy).
      if (!article.contains(active)) restoreFocus.current = false;
      return;
    }
    restoreFocus.current = false;
    const target =
      toggleRef.current ??
      article.querySelector<HTMLButtonElement>("button:not([disabled])");
    target?.focus();
  }, [card, editing]);

  if (leaving)
    return (
      <div
        aria-hidden="true"
        className="flex h-6 items-center gap-2 px-2 text-xs text-muted-foreground"
      >
        <span className="shrink-0 whitespace-nowrap">{label}</span>
        <span className="min-w-0 truncate">{line}</span>
      </div>
    );

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: pointer convenience only; the row's own button is the keyboard path
    <article
      ref={articleRef}
      aria-label="Queued message"
      data-outbox-id={row.id}
      data-outbox-presentation={card ? "card" : "slim"}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && !event.currentTarget.contains(next))
          restoreFocus.current = false;
      }}
      className={
        card
          ? "flex shrink-0 flex-col gap-1 rounded-xl border bg-muted/30 px-3 py-2 text-sm"
          : "group flex h-6 shrink-0 cursor-pointer items-center rounded-md px-2 text-xs text-muted-foreground hover:bg-muted/40"
      }
      onClick={
        card
          ? undefined
          : (event) => {
              if (event.target === toggleRef.current) return;
              setExpanded(true);
            }
      }
    >
      {/* One persistent line in both presentations: its status node is never
          replaced, so a change such as a refusal is announced politely. */}
      <div
        className={`flex w-full min-w-0 gap-2 text-xs text-muted-foreground ${card ? "min-h-6 items-start py-0.5" : "h-6 items-center"}`}
      >
        <span
          role="status"
          className={`flex min-w-0 items-center gap-x-1.5 ${card ? "flex-wrap" : "shrink whitespace-nowrap"}`}
        >
          {uploading ? (
            <UploadRing percentage={percentage} size={card ? 18 : 14} />
          ) : null}
          <span
            className={`shrink-0 whitespace-nowrap ${row.state === "failed" ? "font-medium text-destructive" : ""}`}
          >
            {label}
          </span>
          {reason ? (
            <span
              className={`min-w-0 ${card ? "break-words" : "max-w-[18rem] truncate"}`}
              data-message-code={explained?.code}
              title={reason}
            >
              {reason}
            </span>
          ) : null}
        </span>
        {card && explained?.details ? (
          <UserMessageDetails details={explained.details} />
        ) : null}
        {card ? null : (
          <>
            {uploading ? (
              <span aria-hidden="true" className="shrink-0 tabular-nums">
                {percentage}%
              </span>
            ) : null}
            <button
              ref={toggleRef}
              type="button"
              aria-expanded={false}
              aria-label={`Show queued message: ${line}`}
              className="min-w-0 flex-1 truncate rounded-sm text-left text-foreground/70 outline-none group-hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => {
                restoreFocus.current = true;
                setExpanded(true);
              }}
            >
              {line}
            </button>
          </>
        )}
        {card && !forced ? (
          <button
            ref={toggleRef}
            type="button"
            className="ml-auto shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => {
              restoreFocus.current = true;
              setExpanded(false);
            }}
          >
            Hide
          </button>
        ) : null}
      </div>
      {card ? (
        <>
          {editing ? (
            <OutboxEditor row={row} onClose={() => setEditing(false)} />
          ) : (
            <p className="max-h-32 min-h-0 overflow-y-auto whitespace-pre-wrap break-words">
              {row.message.content}
            </p>
          )}
          {row.attachments.length > 0 ? (
            <p className="shrink-0 truncate text-xs text-muted-foreground">
              {row.attachments.map((attachment) => attachment.name).join(", ")}
            </p>
          ) : null}
          {row.state !== "sending" && !editing ? (
            <div className="mt-1 flex h-6 shrink-0 items-center gap-3 text-xs">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => retryOutbox(row.id))}
              >
                Retry
              </button>
              <button
                type="button"
                disabled={busy || row.deliveryUncertain || row.accepted}
                title={
                  row.deliveryUncertain
                    ? "Retry to confirm delivery before editing"
                    : undefined
                }
                onClick={() =>
                  void run(async () => {
                    await prepareOutboxEditor(row.id);
                    setEditing(true);
                  })
                }
              >
                Edit
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => deleteOutbox(row.id))}
              >
                Delete
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </article>
  );
}

/** Pending sends belong to the captured conversation, never the current draft. */
export function OutboxRows({
  channelId,
  rootId,
}: {
  channelId?: string | null;
  rootId?: string | null;
}) {
  const { rows } = React.useContext(OutboxContext);
  const shown = rows.filter(
    (row) =>
      row.message.channelId === channelId &&
      row.message.rootEventId === (rootId ?? null) &&
      outboxRowPresentation(row) !== "hidden",
  );
  // Which rows the user opened; a row that leaves forgets it.
  const [opened, setOpened] = React.useState<ReadonlySet<string>>(new Set());
  const setOpen = (id: string, open: boolean) =>
    setOpened((current) => {
      if (current.has(id) === open) return current;
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  const shownKey = shown.map((row) => row.id).join(" ");
  const scope = `${channelId ?? ""} ${rootId ?? ""}`;

  // Rows that just left fade out in place, then their slot is dropped in one
  // frame. Never animate the slot's height: the timeline's bottom spacer
  // follows the composer overlay, so a multi-frame collapse would keep the
  // last messages (and their hover actions) moving under the pointer. This is
  // derived during render so the slot stays mounted in the same commit.
  // Reduced motion removes them immediately.
  const latest = React.useRef<readonly OutboxRecord[]>(shown);
  const [track, setTrack] = React.useState<{
    key: string;
    scope: string;
    leaving: ReadonlyArray<{ row: OutboxRecord; until: number }>;
  }>({ key: shownKey, scope, leaving: [] });
  if (track.key !== shownKey || track.scope !== scope) {
    const present = new Set(shown.map((row) => row.id));
    let leaving = track.leaving.filter((entry) => !present.has(entry.row.id));
    if (track.scope !== scope) leaving = [];
    else if (!prefersReducedMotion()) {
      // Only a line fades; a card the user just acted on leaves at once
      // rather than first snapping down to a line.
      const gone = latest.current.filter(
        (row) => !present.has(row.id) && outboxRowPresentation(row) === "slim",
      );
      const goneIds = new Set(gone.map((row) => row.id));
      const until = Date.now() + OUTBOX_ROW_EXIT_MS;
      leaving = [
        ...leaving.filter((entry) => !goneIds.has(entry.row.id)),
        ...gone.map((row) => ({ row, until })),
      ];
    }
    setTrack({ key: shownKey, scope, leaving });
    if ([...opened].some((id) => !present.has(id)))
      setOpened(new Set([...opened].filter((id) => present.has(id))));
  }
  React.useLayoutEffect(() => {
    latest.current = shown;
  });
  React.useEffect(() => {
    if (track.leaving.length === 0) return;
    const next = Math.min(...track.leaving.map((entry) => entry.until));
    const timer = setTimeout(
      () => {
        const now = Date.now();
        setTrack((current) => ({
          ...current,
          leaving: current.leaving.filter((entry) => entry.until > now),
        }));
      },
      Math.max(0, next - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [track.leaving]);

  const leaving = track.leaving.map((entry) => entry.row);
  const presentIds = new Set(shown.map((row) => row.id));
  const items = [
    ...shown.map((row) => ({ row, exiting: false })),
    ...leaving
      .filter((row) => !presentIds.has(row.id))
      .map((row) => ({ row, exiting: true })),
  ].sort((a, b) => a.row.sequence - b.row.sequence);
  if (items.length === 0) return null;
  const anyCard = shown.some(
    (row) => opened.has(row.id) || outboxRowPresentation(row) === "card",
  );
  return (
    <section
      // About three slim lines; any open card (forced or clicked) gets room.
      className={`flex flex-col overflow-y-auto ${anyCard ? "max-h-64" : "max-h-[5.25rem]"}`}
      aria-label="Messages waiting to send"
    >
      {items.map(({ row, exiting }) => {
        return (
          <div
            key={row.id}
            data-outbox-slot={exiting ? "leaving" : "present"}
            className={`shrink-0 pb-1.5 transition-opacity duration-150 ease-out motion-reduce:transition-none ${exiting ? "pointer-events-none opacity-0" : "opacity-100"}`}
          >
            <PendingMessage
              row={row}
              leaving={exiting}
              expanded={opened.has(row.id)}
              setExpanded={(open) => setOpen(row.id, open)}
            />
          </div>
        );
      })}
    </section>
  );
}
