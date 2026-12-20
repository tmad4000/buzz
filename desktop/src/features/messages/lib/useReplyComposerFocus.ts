import type { Editor } from "@tiptap/core";
import { useEffect, useRef, useState } from "react";
import { revealReply } from "./replyReveal";

/** Long enough for a smooth reveal to finish before checking it landed. */
const SMOOTH_SETTLE_MS = 700;
/** After an instant reveal, outlast the frame's layout corrections. */
const INSTANT_SETTLE_MS = 120;

/** One explicit Reply activation, shared with the destination until consumed. */
export type ReplyFocusRequest = { pending: boolean };

export function useReplyComposerFocus(
  {
    editor,
    focusPreserve,
  }: { editor: Editor | null; focusPreserve: () => void },
  replyTarget: { id: string } | null,
  request: ReplyFocusRequest | undefined,
  enabled: boolean,
  canFocusConversation: boolean,
) {
  useEffect(() => {
    if (enabled && replyTarget && !request) focusPreserve();
  }, [enabled, replyTarget, request, focusPreserve]);

  const targetIdRef = useRef(replyTarget?.id);
  targetIdRef.current = replyTarget?.id;
  useEffect(() => {
    if (!enabled || !canFocusConversation || !request?.pending || !editor)
      return;
    let settle: number | undefined;
    const frame = requestAnimationFrame(() => {
      if (!request.pending || editor.isDestroyed || !editor.isEditable) return;
      const input = editor.view.dom;
      if (!input.isConnected || input.closest("[inert]")) return;

      request.pending = false;
      // A late request never takes focus from another field the user is in.
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        active !== input &&
        !input.contains(active) &&
        active.matches('input, textarea, select, [contenteditable="true"]')
      )
        return;
      // ProseMirror focuses without scrolling the browser or moving the caret.
      editor.view.focus();
      // Bead buzz-lanes-ec2: bring the composer and the replied-to message
      // into view together, clear of the floating header and composer dock.
      // A composer docked outside the scroller (the thread panel) reveals
      // its target instead. Nothing moves when both are already visible.
      // Root ruling (12.0, inline-threads :8 option 1): the whole composer
      // form (editor and toolbar, Send included) clears the dock, not just
      // the editor line; Send under the dock was the point of Jacob's
      // request. The reply banner is a sibling just above the form, not
      // inside it; it stays in view through the top margin, which reaches
      // up to the replied-to target above it.
      const composer =
        input.closest<HTMLElement>('[data-testid="message-composer"]') ?? input;
      const reveal = (behavior: ScrollBehavior) => {
        const target = findReplyTarget(input, targetIdRef.current);
        return input.closest("[data-buzz-conversation-scroll]")
          ? revealReply(composer, target, behavior)
          : target
            ? revealReply(target, null, behavior)
            : false;
      };
      const reduce =
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
        false;
      if (!reveal(reduce ? "instant" : "smooth")) return;
      // A layout change during the reveal (the reply target appearing,
      // composer padding, reading-anchor upkeep) can cancel or undo it.
      settle = window.setTimeout(
        () => {
          const still = document.activeElement;
          // Only while the reader is still in this composer.
          if (input.isConnected && still && input.contains(still))
            reveal("instant");
        },
        reduce ? INSTANT_SETTLE_MS : SMOOTH_SETTLE_MS,
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, [editor, enabled, canFocusConversation, request]);
}

/** The replied-to row nearest the composer: its inline thread, panel, scroller. */
function findReplyTarget(
  input: HTMLElement,
  id: string | undefined,
): HTMLElement | null {
  if (!id) return null;
  for (const scope of [
    input.closest('[data-testid="inline-thread"]'),
    input.closest('[data-testid="message-thread-panel"]'),
    input.closest("[data-buzz-conversation-scroll]"),
  ]) {
    for (const row of scope?.querySelectorAll<HTMLElement>(
      "[data-message-id]",
    ) ?? [])
      if (row.dataset.messageId === id) return row;
  }
  return null;
}

type ScopedReplyFocus = ReplyFocusRequest & {
  channelId: string | null;
  rootId: string;
};

/** A Reply focus request that only applies while its channel/root is open. */
export function useScopedReplyFocus(
  channelId: string | null,
  openRootId: string | null | undefined,
) {
  const [focus, setFocus] = useState<ScopedReplyFocus | null>(null);
  const request =
    focus && focus.channelId === channelId && focus.rootId === openRootId
      ? focus
      : undefined;
  useEffect(() => {
    if (focus && !request) setFocus(null);
  }, [focus, request]);
  return [request, setFocus] as const;
}
