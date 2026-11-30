import * as React from "react";
import type { ChannelRead } from "@/features/channels/ui/useChannelRead";
import type { TimelineMessage } from "@/features/messages/types";

/** Late cache refreshes may still reveal the backlog this soon after opening. */
const LANDING_WINDOW_MS = 4_000;
const MAX_LANDING_PAGES = 10;
const STEADY_INTERVAL_MS = 100;
const STEADY_CHECKS = 4;

/**
 * Land a freshly opened channel on its first unread message, once.
 *
 * Only a reader with a position in this channel lands; older pages are loaded
 * first when the backlog is longer than the loaded window. Any scroll, key or
 * pointer input anywhere ends the attempt, including Jump to latest.
 */
export function useUnreadLanding({
  channelId,
  channelRead,
  disabled,
  fetchOlder,
  firstUnreadMessageId,
  hasOlderMessages,
  isFetchingOlder,
  isReady,
  jumpToMessage,
  scroller,
}: {
  channelId: string | null | undefined;
  channelRead: ChannelRead | undefined;
  /** An explicit target or search owns the viewport. */
  disabled: boolean;
  fetchOlder?: () => Promise<void>;
  firstUnreadMessageId: string | null;
  hasOlderMessages: boolean;
  isFetchingOlder: boolean;
  isReady: boolean;
  jumpToMessage: (
    messageId: string,
    options?: { behavior?: ScrollBehavior },
  ) => boolean;
  scroller: HTMLElement | null;
}) {
  const [settledChannel, setSettledChannel] = React.useState<
    string | null | undefined
  >(null);
  const pages = React.useRef(0);
  const settled = settledChannel === channelId;
  const settle = React.useCallback(
    () => setSettledChannel(channelId),
    [channelId],
  );
  const canLand = Boolean(channelRead?.ready && channelRead.hasPosition);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new channel starts a new attempt.
  React.useEffect(() => {
    pages.current = 0;
    setSettledChannel(null);
  }, [channelId]);

  React.useEffect(() => {
    if (disabled) settle();
  }, [disabled, settle]);

  React.useEffect(() => {
    if (settled || !isReady || !channelRead?.ready) return;
    const timer = window.setTimeout(settle, LANDING_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [settled, isReady, channelRead?.ready, settle]);

  React.useEffect(() => {
    if (settled || !scroller) return;
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const name of events)
      window.addEventListener(name, settle, { capture: true, passive: true });
    return () => {
      for (const name of events)
        window.removeEventListener(name, settle, { capture: true });
    };
  }, [settled, scroller, settle]);

  React.useEffect(() => {
    if (
      settled ||
      disabled ||
      !isReady ||
      !canLand ||
      !firstUnreadMessageId ||
      !scroller
    )
      return;
    if (!channelRead?.reachesPosition && hasOlderMessages && fetchOlder) {
      if (pages.current < MAX_LANDING_PAGES) {
        if (!isFetchingOlder) {
          pages.current += 1;
          void fetchOlder();
        }
        return;
      }
    }
    // The initial bottom pin and row measurement both move the viewport for a
    // few frames, so landing holds only once the row stays put.
    let steady = 0;
    const attempt = () => {
      const row = scroller.querySelector(
        `[data-message-id="${CSS.escape(firstUnreadMessageId)}"]`,
      );
      if (row && isWithin(row, scroller)) {
        steady += 1;
        if (steady >= STEADY_CHECKS) settle();
        return;
      }
      steady = 0;
      jumpToMessage(firstUnreadMessageId, { behavior: "auto" });
    };
    attempt();
    const timer = window.setInterval(attempt, STEADY_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    settled,
    disabled,
    isReady,
    canLand,
    firstUnreadMessageId,
    scroller,
    channelRead?.reachesPosition,
    hasOlderMessages,
    isFetchingOlder,
    fetchOlder,
    jumpToMessage,
    settle,
  ]);
}

function isWithin(row: Element, scroller: Element): boolean {
  const rect = row.getBoundingClientRect();
  const bounds = scroller.getBoundingClientRect();
  return rect.top >= bounds.top && rect.top < bounds.bottom;
}

/** Whether the first unread message sits above what the reader can see. */
export function useFirstUnreadIsAbove(
  messages: readonly TimelineMessage[],
  firstUnreadMessageId: string | null,
  scroller: HTMLElement | null,
  renderVersion: number,
): boolean {
  const [above, setAbove] = React.useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: renderVersion re-measures after virtual rows change.
  React.useEffect(() => {
    if (!scroller || !firstUnreadMessageId) {
      setAbove(false);
      return;
    }
    const order = new Map(
      messages.map((message, index) => [message.id, index] as const),
    );
    const target = order.get(firstUnreadMessageId);
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = scroller.getBoundingClientRect().top;
      const rows = scroller.querySelectorAll<HTMLElement>("[data-message-id]");
      for (const row of rows) {
        const index = order.get(row.dataset.messageId ?? "");
        if (index === undefined || row.closest('[data-testid="inline-thread"]'))
          continue;
        if (row.getBoundingClientRect().bottom <= top) continue;
        setAbove(target !== undefined && target < index);
        return;
      }
      setAbove(false);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    schedule();
    scroller.addEventListener("scroll", schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
    };
  }, [messages, firstUnreadMessageId, scroller, renderVersion]);
  return above;
}
