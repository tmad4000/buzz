import { TOP_CHROME_ICON_BUTTON_CLASS } from "@/app/AppTopChrome";
import * as React from "react";
import { createPortal } from "react-dom";
import { MessageSquarePlus } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { isMacPlatform } from "@/shared/lib/platform";
import type { QuickLineSubmission } from "./delivery";
import {
  buildQuickLine,
  contextDefault,
  DESTINATION_LABELS,
  matchesQuickLineShortcut,
  nextDestination,
  preferenceKey,
  quotedContext,
  readDestination,
  recentStatuses,
  rememberDestination,
  type DeliveryStatus,
  type Destination,
  type QuickContext,
} from "./model";

type Props = {
  triggerTarget?: HTMLElement | null;
  scope: string;
  communityId: string;
  viewer: string;
  destinations: Record<Destination, { channelId: string; available: boolean }>;
  /** Destinations the user may pick; defaults to all. One hides the switch. */
  offered?: readonly Destination[];
  captureContext: () => QuickContext;
  mayShareSource: (destination: Destination, context: QuickContext) => boolean;
  send: (
    destination: Destination,
    submission: QuickLineSubmission,
  ) => Promise<{ id: string }>;
  openThread: (channelId: string, eventId?: string) => Promise<boolean>;
};
const ALL_DESTINATIONS: readonly Destination[] = ["paseo", "feedback"];
function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
export function QuickLine(props: Props) {
  const key = preferenceKey(props.communityId, props.viewer);
  const offered = props.offered ?? ALL_DESTINATIONS;
  const switchable = offered.length > 1;
  const [destination, setDestination] = React.useState(() => {
    const saved = readDestination(storage(), key);
    return offered.includes(saved) ? saved : offered[0];
  });
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [context, setContext] = React.useState<QuickContext | null>(null);
  const [include, setInclude] = React.useState(() => ({
    paseo: contextDefault("paseo"),
    feedback: contextDefault("feedback"),
  }));
  const [statuses, setStatuses] = React.useState<DeliveryStatus[]>([]);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = React.useState<DeliveryStatus | null>(
    null,
  );
  const input = React.useRef<HTMLTextAreaElement>(null);
  const inFlight = React.useRef(false);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const changeDestination = (next: Destination) => {
    if (inFlight.current || !offered.includes(next)) return;
    setDestination(next);
    rememberDestination(storage(), key, next);
  };
  const openLine = React.useEffectEvent(() => {
    if (!open) setContext(props.captureContext());
    setOpen(true);
  });
  React.useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          'input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"]',
        )
      )
        return;
      if (!matchesQuickLineShortcut(event, isMacPlatform())) return;
      event.preventDefault();
      openLine();
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, []);
  const submit = async () => {
    if (
      inFlight.current ||
      unconfirmed ||
      !props.destinations[destination].available
    )
      return;
    let submission: QuickLineSubmission;
    try {
      // Validate locally, but leave source serialization to the host's fresh
      // audience check immediately before the existing scoped publication path.
      buildQuickLine(text, null, false);
      submission = { text, context: include[destination] ? context : null };
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Enter a message.");
      return;
    }
    const target = destination;
    const row: DeliveryStatus = {
      id: crypto.randomUUID(),
      destination: target,
      channelId: props.destinations[target].channelId,
      state: "sending",
    };
    inFlight.current = true;
    setPending(true);
    setError(null);
    setStatuses((previous) => recentStatuses(previous, row));
    try {
      const event = await props.send(target, submission);
      if (!alive.current) return;
      setStatuses((previous) =>
        recentStatuses(previous, { ...row, state: "sent", eventId: event.id }),
      );
      setText("");
    } catch {
      if (!alive.current) return;
      // No automatic replay: the server may have accepted a timed-out request.
      setStatuses((previous) =>
        recentStatuses(previous, { ...row, state: "unconfirmed" }),
      );
      setUnconfirmed(row);
      setError(
        "Delivery not confirmed. Check the destination thread before sending again.",
      );
    } finally {
      inFlight.current = false;
      if (alive.current) setPending(false);
    }
  };
  const sharingSource = Boolean(
    context && props.mayShareSource(destination, context),
  );
  const trigger = (
    <PopoverTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="QuickLine"
        // In the top chrome it matches the fixed-size native-adjacent controls.
        className={
          props.triggerTarget ? TOP_CHROME_ICON_BUTTON_CLASS : undefined
        }
        title="QuickLine (Ctrl/⌘ Shift J)"
        data-testid="quick-line-trigger"
      >
        <MessageSquarePlus />
      </Button>
    </PopoverTrigger>
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next && !open) setContext(props.captureContext());
        setOpen(next);
      }}
    >
      {props.triggerTarget ? (
        createPortal(trigger, props.triggerTarget)
      ) : (
        <div className="fixed right-14 top-1 z-50">{trigger}</div>
      )}
      <PopoverContent
        align="end"
        className="w-[min(24rem,calc(100vw-2rem))]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
      >
        <form
          aria-label="QuickLine"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-sm font-medium">QuickLine</span>
            {switchable ? (
              <button
                type="button"
                disabled={pending}
                aria-label={`Destination: ${DESTINATION_LABELS[destination]}. Switch destination`}
                className="rounded-full border px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-primary"
                onClick={() => changeDestination(nextDestination(destination))}
              >
                {DESTINATION_LABELS[destination]} ▾
              </button>
            ) : (
              <span
                data-testid="quick-line-destination"
                className="rounded-full border px-2 py-1 text-xs text-muted-foreground"
              >
                {DESTINATION_LABELS[destination]}
              </span>
            )}
          </div>
          <textarea
            ref={input}
            aria-label="QuickLine message"
            rows={2}
            maxLength={8000}
            value={text}
            disabled={pending}
            placeholder="What would you like to say?"
            className="w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-primary"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.repeat) return;
              if (
                switchable &&
                event.key === "Tab" &&
                !event.shiftKey &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey
              ) {
                event.preventDefault();
                changeDestination(nextDestination(destination));
              }
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !event.altKey &&
                !event.shiftKey
              ) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={include[destination]}
                disabled={pending}
                onChange={(event) =>
                  setInclude((previous) => ({
                    ...previous,
                    [destination]: event.target.checked,
                  }))
                }
              />
              Include context
            </label>
            {switchable ? (
              <span className="text-xs text-muted-foreground">
                Tab switches destination
              </span>
            ) : null}
          </div>
          {include[destination] && context ? (
            <details className="mt-2 text-xs">
              <summary>Context preview</summary>
              <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words">
                {quotedContext(context, sharingSource)}
              </pre>
              {!sharingSource ? (
                <p className="mt-1 text-muted-foreground">
                  Channel details and selected text stay private outside their
                  audience.
                </p>
              ) : null}
            </details>
          ) : null}
          {!props.destinations[destination].available ? (
            <p className="mt-2 text-xs text-muted-foreground">
              This destination is not available in the current account and
              community.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
          {unconfirmed ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={async () => {
                const captured = unconfirmed;
                if (
                  (await props.openThread(captured.channelId)) &&
                  alive.current
                )
                  setUnconfirmed((current) =>
                    current?.id === captured.id ? null : current,
                  );
              }}
            >
              Check destination thread
            </Button>
          ) : null}
          <div className="mt-3 flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={
                pending ||
                unconfirmed !== null ||
                !text.trim() ||
                !props.destinations[destination].available
              }
            >
              {pending ? "Sending…" : "Send"}
            </Button>
          </div>
        </form>
        {statuses.length ? (
          <ol
            aria-label="Recent QuickLine sends"
            className="mt-3 space-y-1 border-t pt-2 text-xs"
          >
            {statuses.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className="text-left underline-offset-2 hover:underline"
                  disabled={row.state === "sending"}
                  onClick={() =>
                    void props.openThread(row.channelId, row.eventId)
                  }
                >
                  {DESTINATION_LABELS[row.destination]} ·{" "}
                  {row.state === "sent"
                    ? "Sent · Open thread"
                    : row.state === "sending"
                      ? "Sending…"
                      : "Not confirmed · Check thread"}
                </button>
              </li>
            ))}
          </ol>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
