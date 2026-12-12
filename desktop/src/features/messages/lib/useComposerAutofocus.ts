import type { Editor } from "@tiptap/core";
import * as React from "react";
import { ConversationViewContext } from "@/features/conversations/ConversationViewContext";

/**
 * Focus the composer editor on mount and whenever the active draft key
 * changes (channel switch, thread open).
 *
 * Matches the behaviour of Slack/Discord/Signal: the composer is ready to
 * accept typing without an explicit click. The `focus` callback is expected
 * to no-op until the underlying editor is mounted, and to change identity
 * once that happens — so listing it as a dep recovers from the
 * editor-not-ready-yet case on first render.
 *
 * The effect trigger deliberately excludes `disabled`: callers pass a
 * disabled flag that includes transient state like `isSending`, which would
 * otherwise re-fire autofocus after every send. When the main channel and
 * an open thread panel both have composers mounted, that race let the main
 * composer steal focus from the thread composer post-send. We only autofocus
 * on mount and on real navigation events (draft-key change).
 *
 * Guards:
 *  - Skip if the composer is currently disabled (archived channel, no
 *    channel, or in-flight send at the moment of mount).
 *  - Skip if focus already lives in another text-entry surface (open
 *    dialog input, search box, etc.) so we don't yank focus from the user.
 *  - When the editor becomes ready after navigation (`focus` changes
 *    identity for the same draft key), focus it only if focus has not moved
 *    since that navigation. Otherwise a late editor would take focus back
 *    from a control or open popover the user reached meanwhile (bead
 *    buzz-lanes-d0j).
 *  - Skip if focus is inside open popper content (a popover, menu or select
 *    portaled by Radix). A composer that mounts late, as the huddle room's
 *    does, must not close the menu the user just opened (bead
 *    buzz-lanes-d0j: the voice menu closed on focus-outside).
 */
export function useComposerAutofocus(
  focus: () => void,
  draftKey: string | null | undefined,
  disabled: boolean,
) {
  // We read `disabled` at execution time but intentionally don't depend on
  // it — see the comment above.
  const view = React.useContext(ConversationViewContext);
  const disabledRef = React.useRef(disabled);
  // Pane navigation manages initial/header focus explicitly. Mounting a
  // second composer must not steal keyboard input from the existing view.
  disabledRef.current = disabled || view !== null;

  const navigationRef = React.useRef<{
    draftKey: string | null | undefined;
    active: Element | null;
  } | null>(null);

  React.useEffect(() => {
    if (typeof document === "undefined") return;
    const active = document.activeElement as HTMLElement | null;
    const navigation = navigationRef.current;
    // Record every navigation, even a disabled one, so returning to an
    // earlier draft is a fresh navigation rather than a late re-run.
    if (!navigation || navigation.draftKey !== draftKey) {
      navigationRef.current = { draftKey, active };
      if (disabledRef.current) return;
    } else if (disabledRef.current) {
      return;
    } else if (
      active &&
      active !== document.body &&
      active !== navigation.active
    ) {
      return;
    }
    if (active && active !== document.body) {
      const tag = active.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        active.isContentEditable ||
        active.closest("[data-radix-popper-content-wrapper]")
      ) {
        return;
      }
    }
    focus();
  }, [draftKey, focus]);
}

/** Explicit takeover restores focus only in its foreground conversation. */
export function useComposerTakeoverFocus(
  editor: Editor | null,
  focus: () => void,
  presentation: { takeFocus: () => boolean } | null,
  canFocusConversation: boolean,
) {
  React.useLayoutEffect(() => {
    if (
      !canFocusConversation ||
      document.visibilityState !== "visible" ||
      !document.hasFocus()
    ) {
      presentation?.takeFocus();
      return;
    }
    if (!editor || editor.isDestroyed || !editor.view.dom.isConnected) return;
    if (presentation?.takeFocus()) focus();
  }, [presentation, editor, focus, canFocusConversation]);
}
