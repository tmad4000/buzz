import {
  ConversationViewContext,
  useConversationReadAdmission,
} from "@/features/conversations/ConversationViewContext";
import * as React from "react";
import type { ReplyReadMode } from "@/features/channels/readState/replyReadState";
import { closestScroller, observeRowDwell } from "../lib/rowDwell";
import type { TimelineMessage } from "../types";

type Reveal = (messages: TimelineMessage[], rootId?: string) => void;

const ROW = '[data-testid="message-row"][data-message-id]';

/**
 * A thread already in the address at launch was restored, not opened. It becomes
 * deliberate once the reader closes it and opens one again.
 */
let restoredLocation: string | null =
  typeof window === "undefined" ? null : (window.location?.href ?? null);

function isRestored(headId: string | null): boolean {
  return Boolean(headId && restoredLocation?.includes(headId));
}

/** How long a deliberate reveal may wait for the replies it opened. */
const REVEAL_LOAD_MS = 5_000;

/**
 * Newest reply covered by a deliberate reveal (opening a thread or a branch).
 * Anything that arrives afterwards needs its own act. Null when nothing was
 * deliberately revealed.
 */
export function useRevealBound(
  key: string | null,
  headId: string | null,
  messages: readonly Pick<TimelineMessage, "createdAt">[],
): number | null {
  const bound = React.useRef<{
    key: string;
    at: number;
    loadBy: number;
  } | null>(null);
  // Only leaving the restored thread itself ends its restored status; a view
  // that merely has no thread yet says nothing about it.
  if (bound.current?.at === -1 && bound.current.key !== key)
    restoredLocation = null;
  if (key === null) bound.current = null;
  else if (bound.current === null && isRestored(headId))
    bound.current = { key, at: -1, loadBy: 0 };
  else if (bound.current?.key !== key)
    bound.current = {
      key,
      at: revealBound(messages),
      loadBy: messages.length > 0 ? 0 : Date.now() + REVEAL_LOAD_MS,
    };
  else if (messages.length > 0 && bound.current.loadBy > 0) {
    // The reveal came before the replies it shows. Their own timestamps count,
    // even when a sender's clock runs ahead of this one; a first reply that
    // arrives much later does not.
    if (Date.now() < bound.current.loadBy)
      bound.current.at = newestAt(messages, bound.current.at);
    bound.current.loadBy = 0;
  }
  const at = bound.current?.at ?? -1;
  return at < 0 ? null : at;
}

export function revealBound(
  messages: readonly Pick<TimelineMessage, "createdAt">[],
  known: number | null = null,
): number {
  return newestAt(
    messages,
    Math.max(Math.floor(Date.now() / 1_000), known ?? 0),
  );
}

function newestAt(
  messages: readonly Pick<TimelineMessage, "createdAt">[],
  floor: number,
): number {
  return messages.reduce(
    (latest, message) => Math.max(latest, message.createdAt),
    floor,
  );
}

/**
 * Acknowledge thread replies.
 *
 * "explicit": a mounted, auto-expanded or scrolled-past reply stays New. Only a
 * click or Shift+U on the reply, or a deliberate reveal up to `revealedAt`,
 * acknowledges it. "after-seen": a reply displayed for a second is acknowledged.
 */
export function useVisibleThreadReplies(
  container: React.RefObject<HTMLElement | null>,
  messages: TimelineMessage[],
  onReveal: Reveal | undefined,
  rootId: string,
  scope: string,
  {
    mode,
    revealedAt = null,
    painted = messages,
  }: {
    mode: ReplyReadMode;
    revealedAt?: number | null;
    /** Rows on screen; stays populated while a newer list is being prepared. */
    painted?: TimelineMessage[];
  },
) {
  const { admitted, canRead } = useConversationReadAdmission();
  const view = React.useContext(ConversationViewContext);
  scope = JSON.stringify([scope, view?.viewInstanceId ?? null]);
  const sent = React.useRef({ scope, ids: new Set<string>() });
  React.useLayoutEffect(() => {
    if (sent.current.scope !== scope) sent.current = { scope, ids: new Set() };
  }, [scope]);

  React.useEffect(() => {
    const root = container.current;
    if (!admitted || !root || !onReveal || mode !== "explicit") return;
    const rows = new Map(
      painted
        .filter((message) => !message.pending)
        .map((message) => [message.id, message]),
    );
    const act = (event: MouseEvent | KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.target instanceof HTMLElement) ||
        event.target.closest(
          'textarea, input, [contenteditable="true"], button, [role="button"], [role="menuitem"]',
        ) ||
        !canRead()
      )
        return;
      const row = event.target.closest<HTMLElement>(ROW);
      const message =
        row && root.contains(row)
          ? rows.get(row.dataset.messageId ?? "")
          : null;
      if (!message) return;
      if (event instanceof KeyboardEvent) {
        if (!isMarkReadShortcut(event)) return;
        event.preventDefault();
      }
      onReveal([message], rootId);
    };
    root.addEventListener("click", act);
    root.addEventListener("keydown", act);
    return () => {
      root.removeEventListener("click", act);
      root.removeEventListener("keydown", act);
    };
  }, [container, painted, onReveal, rootId, admitted, canRead, mode]);

  React.useEffect(() => {
    const root = container.current;
    if (
      !admitted ||
      !root ||
      !onReveal ||
      (mode === "explicit" && revealedAt === null) ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const eligible = new Map(
      messages
        .filter(
          (message) =>
            !message.pending &&
            (mode === "after-seen" ||
              (revealedAt !== null && message.createdAt <= revealedAt)),
        )
        .map((message) => [message.id, message]),
    );
    const nodes: HTMLElement[] = [];
    for (const row of root.querySelectorAll<HTMLElement>(ROW)) {
      if (!eligible.has(row.dataset.messageId ?? "")) continue;
      const body = row.querySelector<HTMLElement>(
        '[data-testid="message-body"]',
      );
      if (body) nodes.push(body);
    }
    if (nodes.length === 0) return;
    const seen = (shown: readonly Element[]) => {
      if (!canRead() || sent.current.scope !== scope) return;
      const revealed: TimelineMessage[] = [];
      for (const node of shown) {
        if (!root.contains(node)) continue;
        const id = node.closest<HTMLElement>('[data-testid="message-row"]')
          ?.dataset.messageId;
        const message = id ? eligible.get(id) : undefined;
        if (message && !sent.current.ids.has(message.id)) {
          sent.current.ids.add(message.id);
          revealed.push(message);
        }
      }
      if (revealed.length) onReveal(revealed, rootId);
    };
    if (mode === "after-seen") {
      return observeRowDwell(nodes, {
        root: closestScroller(root),
        canRead,
        onSeen: (node) => seen([node]),
      });
    }
    let alive = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!alive) return;
        seen(
          entries
            .filter(
              ({ isIntersecting, target }) =>
                isIntersecting &&
                target.isConnected &&
                target.getClientRects().length > 0,
            )
            .map(({ target }) => target),
        );
      },
      { threshold: 0.01 },
    );
    for (const node of nodes) observer.observe(node);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [
    container,
    messages,
    onReveal,
    rootId,
    scope,
    admitted,
    canRead,
    mode,
    revealedAt,
  ]);
}

/** Shift+U with no other modifier, outside composition and key repeat. */
export function isMarkReadShortcut(event: KeyboardEvent): boolean {
  return (
    event.shiftKey &&
    event.key.toLowerCase() === "u" &&
    !event.isComposing &&
    !event.repeat &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  );
}
