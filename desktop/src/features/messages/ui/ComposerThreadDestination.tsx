import * as React from "react";
import type { MainTimelineEntry } from "../lib/threadPanel";
import {
  type ThreadRoutingScope,
  resolveManualThreadDestination,
} from "../lib/threadRouting";
import { SendToThreadPicker } from "./SendToThreadPicker";

type Destination = { id: string | null; title: string };

export function useComposerThreadDestination(
  scope: readonly (string | boolean | null | undefined)[],
) {
  const key = JSON.stringify(scope);
  const [visit, setVisit] = React.useState<{
    key: string;
    destination: Destination | null;
  }>({
    key,
    destination: null,
  });
  if (visit.key !== key) setVisit({ key, destination: null });
  const destination = visit.key === key ? visit.destination : null;
  const set = React.useCallback(
    (destination: Destination) => setVisit({ key, destination }),
    [key],
  );
  const clear = React.useCallback(() => {
    setVisit((current) =>
      current === visit ? { key, destination: null } : current,
    );
  }, [key, visit]);
  return { destination, set, clear, pickerKey: key };
}

function ComposerThreadDestination({
  clear,
  destination,
  set,
  disabled,
  entries,
  focusDraft,
  getDraft,
  hasDraft,
  send,
  scope,
}: {
  destination: Destination | null;
  clear: () => void;
  set: (destination: Destination) => void;
  disabled: boolean;
  entries: readonly MainTimelineEntry[];
  focusDraft: () => void;
  getDraft: () => string;
  hasDraft: boolean;
  send: (id: string | null) => void;
  scope?: ThreadRoutingScope;
}) {
  const unavailable =
    destination &&
    resolveManualThreadDestination(destination.id, scope, entries) ===
      undefined;
  return (
    <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1">
      {destination ? (
        <button
          aria-label={`Clear destination: ${destination.title}`}
          className="max-w-64 truncate rounded bg-muted px-2 py-1 text-xs hover:bg-accent focus-visible:ring-2"
          data-testid="composer-thread-destination"
          disabled={disabled}
          onClick={() => {
            clear();
            focusDraft();
          }}
          title={`Clear destination: ${destination.title}`}
          type="button"
        >
          <span aria-hidden="true">→ </span>
          {destination.title}
          <span aria-hidden="true"> ×</span>
        </button>
      ) : null}
      {unavailable ? (
        <span role="status" className="text-xs text-muted-foreground">
          Destination unavailable
        </span>
      ) : null}
      <SendToThreadPicker
        choosingBeforeSend={Boolean(destination) || !hasDraft}
        disabled={disabled}
        entries={entries}
        focusDraft={focusDraft}
        getDraft={getDraft}
        onPick={(id, title) => {
          if (destination || !hasDraft) {
            set({ id, title });
            return true;
          }
          send(id);
        }}
        threadHeadId={scope?.headId}
      />
    </div>
  );
}

export function composerThreadDestinationControl(
  routing: ReturnType<typeof useComposerThreadDestination>,
  props: Omit<
    React.ComponentProps<typeof ComposerThreadDestination>,
    "entries" | "destination" | "set" | "clear"
  > & {
    entries?: readonly MainTimelineEntry[];
  },
) {
  return props.entries ? (
    <ComposerThreadDestination
      key={routing.pickerKey}
      {...routing}
      {...props}
      entries={props.entries}
    />
  ) : null;
}
