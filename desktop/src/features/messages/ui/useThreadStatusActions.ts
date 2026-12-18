import { toUserMessage } from "@/shared/messages/toUserMessage";
import * as React from "react";

import type { RelayEvent } from "@/shared/api/types";
import {
  THREAD_STATUS_HOTKEYS,
  withOwnPublishedStatus,
  type ThreadStatusState,
  type ThreadStatusView,
} from "@/features/messages/lib/threadStatus";
import { publishThreadStatus } from "@/features/messages/threadStatusPublish";

/** True where the viewer may publish thread status (a channel member). */
export const ThreadStatusWritableContext = React.createContext(false);

export type ThreadStatusActions = {
  pending: ThreadStatusState | null;
  error: string | null;
  setStatus: (state: ThreadStatusState) => void;
  /** Row-level O/P/D/X; returns true when the key was handled. */
  handleHotkey: (event: React.KeyboardEvent) => boolean;
};

/** Default turn when moving to `state` (the waiting-on picker is slice 3). */
export function nextThreadStatusTurn(
  state: ThreadStatusState,
  current: ThreadStatusView | undefined,
  viewerPubkey: string,
): string[] {
  if (state === "in-progress") {
    return current?.status === "in-progress" && current.turn.length > 0
      ? current.turn
      : [viewerPubkey.toLowerCase()];
  }
  if (state === "open") {
    return current?.status === "open" ? current.turn : [];
  }
  return [];
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, [contenteditable='true']") !== null
  );
}

/** Keyboard shortcut state for a key event, or null (any modifier opts out). */
export function threadStatusHotkey(
  event: Pick<
    KeyboardEvent,
    "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "repeat" | "target"
  >,
): ThreadStatusState | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return null;
  if (event.repeat || isEditableTarget(event.target)) return null;
  return THREAD_STATUS_HOTKEYS[event.key] ?? null;
}

/**
 * Set-status actions for one thread root. Publishing never marks anything
 * read; the projection updates when the relay echoes the event.
 */
export function useThreadStatusActions({
  rootId,
  channelId,
  current,
  viewerPubkey,
  enabled,
}: {
  rootId: string;
  channelId: string | null | undefined;
  current: ThreadStatusView | undefined;
  viewerPubkey: string | undefined;
  enabled: boolean;
}): ThreadStatusActions | null {
  const [pending, setPending] = React.useState<ThreadStatusState | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const generation = React.useRef(0);
  // One publish per root at a time: a second change before the echo would
  // reuse a stale prev and show a false "changed concurrently" (CONTRACT §3.1).
  const inFlight = React.useRef(false);
  // Our last published status until the projection echoes it.
  const published = React.useRef<RelayEvent | null>(null);
  const currentRef = React.useRef(current);
  currentRef.current = current;
  React.useEffect(() => () => void generation.current++, []);

  const setStatus = React.useCallback(
    (state: ThreadStatusState) => {
      if (!channelId || !viewerPubkey || inFlight.current) return;
      const latest = withOwnPublishedStatus(
        currentRef.current,
        published.current,
        rootId,
        channelId,
      );
      if (latest === currentRef.current) published.current = null;
      // Re-choosing the same state is a no-op unless it acknowledges a conflict.
      if ((latest?.status ?? "none") === state && !latest?.conflict) return;
      const run = ++generation.current;
      inFlight.current = true;
      setPending(state);
      setError(null);
      publishThreadStatus(
        {
          rootId,
          channelId,
          state,
          turn: nextThreadStatusTurn(state, latest, viewerPubkey),
        },
        latest,
        viewerPubkey,
      )
        .then((event) => {
          published.current = event;
        })
        .catch((cause: unknown) => {
          if (run !== generation.current) return;
          const message = toUserMessage(cause, { area: "generic" });
          setError(`Couldn't set the thread status. ${message.reason}`);
        })
        .finally(() => {
          inFlight.current = false;
          if (run === generation.current) setPending(null);
        });
    },
    [channelId, rootId, viewerPubkey],
  );

  const handleHotkey = React.useCallback(
    (event: React.KeyboardEvent) => {
      const state = threadStatusHotkey(event);
      if (!state) return false;
      event.preventDefault();
      event.stopPropagation();
      setStatus(state);
      return true;
    },
    [setStatus],
  );

  if (!enabled || !channelId || !viewerPubkey) return null;
  return { pending, error, setStatus, handleHotkey };
}
