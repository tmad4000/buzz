import { useFeatureEnabled } from "@/shared/features";
import { useAppNavigation } from "@/app/navigation/useAppNavigation";
import type { threadParentQuote } from "@/features/messages/lib/threadParentQuote";

export function ThreadParentQuoteChip({
  channelId,
  quote,
  onJumpToThreadMessage,
  inThreadPanel = false,
}: {
  channelId: string;
  quote: NonNullable<ReturnType<typeof threadParentQuote>>;
  inThreadPanel?: boolean;
  onJumpToThreadMessage?: (rootId: string, messageId: string) => void;
}) {
  const { goChannel } = useAppNavigation();
  const enabled = useFeatureEnabled("agentReplyUx");
  // Thread panels and inline threads (inThreadPanel) show the cue whenever the
  // caller's layout rule asks for it (needsParentQuote); route-based fallbacks
  // without a local guarded jump keep the agentReplyUx experiment.
  const panelCue = inThreadPanel && Boolean(onJumpToThreadMessage);
  if (!enabled && !panelCue) return null;
  const parentLabel =
    panelCue && quote.parentAuthor
      ? `${quote.parentAuthor}: ${quote.excerpt}`
      : quote.excerpt;
  const jumpToParent = () => {
    if (onJumpToThreadMessage) {
      onJumpToThreadMessage(quote.rootId, quote.parentId);
      return;
    }
    void goChannel(channelId, {
      messageId: quote.parentId,
      threadRootId: quote.rootId,
      force: true,
    });
  };
  return (
    <div className="min-w-0 pb-0.5 pl-14 pt-1">
      {!quote.parentLoaded ? (
        // Not loaded here (e.g. inside a collapsed or unpaged fold): the same
        // jump loads or opens the parent's context and highlights it.
        <button
          type="button"
          data-testid="thread-parent-stub"
          data-parent-message-id={quote.parentId}
          className="inline-flex min-h-6 items-center rounded px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title="reply to earlier message: jump to it"
          aria-label="reply to earlier message: jump to it"
          onClick={jumpToParent}
        >
          reply to earlier message
        </button>
      ) : (
        <button
          type="button"
          data-testid="thread-parent-quote"
          data-parent-message-id={quote.parentId}
          className="block max-w-full truncate rounded bg-muted/60 px-2 py-0.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={`Jump to parent: ${parentLabel}`}
          aria-label={`Jump to parent: ${parentLabel}`}
          onClick={jumpToParent}
        >
          <span aria-hidden="true">{panelCue ? "↳ " : "↪ "}</span>
          {panelCue ? `Replying to ${parentLabel}` : `re: ${quote.excerpt}`}
        </button>
      )}
    </div>
  );
}
