import { Check } from "lucide-react";

/** The small deliberate "I'm caught up" control under the newest message. */
export function MarkChannelReadFooter({
  onMarkRead,
}: {
  onMarkRead: () => void;
}) {
  return (
    // Takes no layout space: it appears and disappears under a pinned timeline,
    // which must not shift beneath the pointer.
    <div className="relative h-0">
      <button
        type="button"
        className="absolute right-3 bottom-0 z-10 flex items-center bg-background gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="channel-mark-read"
        onClick={onMarkRead}
        title="Mark read (Shift+U)"
      >
        <Check aria-hidden className="size-3.5" />
        Mark read
      </button>
    </div>
  );
}
