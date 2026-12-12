import * as React from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { toast } from "sonner";

import type { TimelineMessage } from "@/features/messages/types";
import {
  isPinnableThreadId,
  threadPinTitleFromBody,
} from "@/features/sidebar/lib/sidebarThreadPins";
import { useSidebarThreadPins } from "@/features/sidebar/lib/useSidebarThreadPins";
import { KIND_HUDDLE_STARTED } from "@/shared/constants/kinds";
import {
  hasPrimaryShortcutModifier,
  isMacPlatform,
} from "@/shared/lib/platform";
import { Button } from "@/shared/ui/button";
import { DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";

export const PIN_THREAD_LABEL = "Pin thread to sidebar";
export const UNPIN_THREAD_LABEL = "Unpin thread from sidebar";

/** A delivered top-level message: the root a thread hangs from. */
export function canPinThreadRoot(message: TimelineMessage) {
  return (
    !message.pending &&
    !message.parentId &&
    !message.rootId &&
    message.depth === 0 &&
    message.kind !== KIND_HUDDLE_STARTED &&
    isPinnableThreadId(message.id)
  );
}

/** ⇧⌘P on macOS, Ctrl+Shift+P elsewhere; rejects Alt and auto-repeat. */
export function isPinThreadShortcut(event: KeyboardEvent) {
  return (
    hasPrimaryShortcutModifier(event) &&
    event.shiftKey &&
    !event.altKey &&
    !event.repeat &&
    event.key.toLowerCase() === "p"
  );
}

function useToggleThreadPin(channelId: string, root: TimelineMessage) {
  const { available, isPinned, pin, unpin } = useSidebarThreadPins();
  const pinned = isPinned(root.id);
  const toggle = React.useCallback(() => {
    if (!available) return;
    if (pinned) {
      if (unpin(root.id)) toast.success("Unpinned from sidebar");
    } else if (
      pin({ id: root.id, channelId, title: threadPinTitleFromBody(root.body) })
    ) {
      toast.success("Pinned to sidebar");
    }
  }, [available, channelId, pin, pinned, root.body, root.id, unpin]);
  return { available, pinned, toggle };
}

/** "Pin thread to sidebar" in a thread root's More menu (mounted only while open). */
export function ThreadSidebarPinMenuItem({
  channelId,
  message,
}: {
  channelId: string;
  message: TimelineMessage;
}) {
  const { available, pinned, toggle } = useToggleThreadPin(channelId, message);
  if (!available) return null;
  return (
    <DropdownMenuItem
      data-testid={`sidebar-thread-pin-${message.id}`}
      onSelect={toggle}
    >
      {pinned ? (
        <PanelLeftClose className="h-4 w-4" />
      ) : (
        <PanelLeftOpen className="h-4 w-4" />
      )}
      {pinned ? UNPIN_THREAD_LABEL : PIN_THREAD_LABEL}
    </DropdownMenuItem>
  );
}

/** Full-thread view header toggle; also owns the hotkey while the view is open. */
export function ThreadSidebarPinButton({
  channelId,
  threadHead,
}: {
  channelId: string | null;
  threadHead: TimelineMessage | null;
}) {
  if (!channelId || !threadHead || !canPinThreadRoot(threadHead)) return null;
  return <ThreadSidebarPinToggle channelId={channelId} root={threadHead} />;
}

function ThreadSidebarPinToggle({
  channelId,
  root,
}: {
  channelId: string;
  root: TimelineMessage;
}) {
  const { available, pinned, toggle } = useToggleThreadPin(channelId, root);
  const toggleRef = React.useRef(toggle);
  toggleRef.current = toggle;

  React.useEffect(() => {
    if (!available) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // One open thread view owns the shortcut; a handled event is not reused.
      if (event.defaultPrevented || !isPinThreadShortcut(event)) return;
      event.preventDefault();
      toggleRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [available]);

  if (!available) return null;
  const label = pinned ? UNPIN_THREAD_LABEL : PIN_THREAD_LABEL;
  const shortcut = isMacPlatform() ? "⇧⌘P" : "Ctrl+Shift+P";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-keyshortcuts={
            isMacPlatform() ? "Meta+Shift+P" : "Control+Shift+P"
          }
          // A toggle keeps one name; its pressed state says whether it is pinned.
          aria-label={PIN_THREAD_LABEL}
          aria-pressed={pinned}
          className="h-8 w-8 rounded-full p-0"
          data-testid="thread-sidebar-pin-toggle"
          onClick={toggle}
          size="sm"
          type="button"
          variant={pinned ? "secondary" : "ghost"}
        >
          {pinned ? (
            <PanelLeftClose aria-hidden className="!h-4 !w-4" />
          ) : (
            <PanelLeftOpen aria-hidden className="!h-4 !w-4" />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{`${label} (${shortcut})`}</TooltipContent>
    </Tooltip>
  );
}
