import type { Editor } from "@tiptap/core";
import { useEffect, useState } from "react";

/** Long enough for a smooth reveal to finish before checking it landed. */
const SMOOTH_SETTLE_MS = 700;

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
      const hidden = () => {
        const rect = input.getBoundingClientRect();
        const container = input
          .closest("[data-buzz-conversation-scroll]")
          ?.getBoundingClientRect();
        const top = Math.max(0, container?.top ?? 0);
        const bottom = Math.min(
          window.innerHeight,
          container?.bottom ?? Infinity,
        );
        return rect.top < top || rect.bottom > bottom;
      };
      if (!hidden()) return;
      const reduce = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      input.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: reduce ? "instant" : "smooth",
      });
      // A layout change during the animation (the reply target appearing,
      // composer padding, reading-anchor upkeep) can cancel a smooth scroll.
      if (!reduce)
        settle = window.setTimeout(() => {
          const still = document.activeElement;
          // Only while the reader is still in this composer.
          if (input.isConnected && still && input.contains(still) && hidden())
            input.scrollIntoView({ block: "nearest", behavior: "instant" });
        }, SMOOTH_SETTLE_MS);
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, [editor, enabled, canFocusConversation, request]);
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
