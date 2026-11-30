import type { RouterHistory } from "@tanstack/react-router";
import * as React from "react";
import { allowNavigation } from "@/app/navigation/navigationGuard";
import { explicitReplyQuote } from "@/features/messages/lib/threadParentQuote";
import type { TimelineMessage } from "@/features/messages/types";
import { ReplyParentCue } from "@/features/messages/ui/ReplyParentCue";
import {
  captureReadingPosition,
  restoreReadingPosition,
} from "@/features/messages/ui/timelineReadingPosition";
import { useSendScrollReturn } from "@/features/messages/ui/useSendScrollReturn";

export function useInboxReplyParentCue({
  channelId,
  history,
  messages,
  scope,
  scroller,
}: {
  channelId: string | null;
  history?: RouterHistory;
  messages: readonly TimelineMessage[];
  scope: string | null;
  scroller: React.RefObject<HTMLDivElement | null>;
}) {
  const byId = React.useMemo(
    () => new Map(messages.map((message) => [message.id, message] as const)),
    [messages],
  );
  const ids = React.useMemo(() => [...byId.keys()], [byId]);
  const [highlight, setHighlight] = React.useState<{
    id: string;
    scope: string;
  } | null>(null);
  React.useEffect(() => {
    if (!highlight) return;
    const timeout = window.setTimeout(() => setHighlight(null), 2_000);
    return () => window.clearTimeout(timeout);
  }, [highlight]);
  const flow = useSendScrollReturn({
    history,
    scope,
    getView: () => ({
      container: scroller.current,
      capture: () =>
        scroller.current ? captureReadingPosition(scroller.current, ids) : null,
      prepare: () => {},
      jump: (id) => {
        const container = scroller.current;
        const row =
          container &&
          Array.from(
            container.querySelectorAll<HTMLElement>("[data-message-id]"),
          ).find((message) => message.dataset.messageId === id);
        if (!container || !row || !scope) return false;
        const containerRect = container.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        container.scrollTop +=
          rowRect.top -
          containerRect.top -
          Math.max(0, (containerRect.height - rowRect.height) / 2);
        setHighlight({ id, scope });
        return true;
      },
      restore: (position) => {
        setHighlight(null);
        if (scroller.current)
          return restoreReadingPosition(
            scroller.current,
            position,
            ids,
            () => false,
          );
      },
    }),
  });

  const render = (message: TimelineMessage) => {
    if (!channelId || !scope) return null;
    const quote = explicitReplyQuote(message, byId, channelId);
    return quote ? (
      <ReplyParentCue
        quote={quote}
        onJump={
          history
            ? (rootId, messageId) => {
                if (
                  allowNavigation({
                    kind: "channel-message",
                    channelId,
                    messageId,
                    threadRootId: rootId,
                  })
                )
                  flow.jumpFromReading(messageId, () => {});
              }
            : undefined
        }
      />
    ) : null;
  };
  return {
    render,
    notice: flow.notice,
    highlightId: highlight?.scope === scope ? highlight?.id : undefined,
  };
}
