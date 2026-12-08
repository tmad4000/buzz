import type { ExplicitReplyQuote } from "../lib/threadParentQuote";

const styles =
  "max-w-full min-w-0 self-start truncate rounded bg-muted/60 px-2 py-0.5 text-left text-xs text-muted-foreground";

/** Present an already scoped, explicitly referenced parent. */
export function ReplyParentCue({
  quote,
  onJump,
}: {
  quote: ExplicitReplyQuote;
  onJump?: (rootId: string, parentId: string) => void;
}) {
  if (!quote.parentLoaded) {
    return (
      <span className={styles} data-testid="thread-parent-stub">
        Replying to an earlier message
      </span>
    );
  }

  const author = quote.parentAuthor ?? "Unknown author";
  const points = Array.from(quote.excerpt);
  const excerpt =
    points.length > 96 ? `${points.slice(0, 96).join("")}…` : quote.excerpt;
  const label = `${author}: ${excerpt}`;
  const content = (
    <>
      <span aria-hidden="true">↳ </span>Replying to {label}
    </>
  );
  if (!onJump) return <span className={styles}>{content}</span>;

  return (
    <button
      aria-label={`Jump to parent: ${label}`}
      className={`block ${styles} hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring`}
      data-parent-message-id={quote.parentId}
      data-testid="thread-parent-quote"
      onClick={() => onJump(quote.rootId, quote.parentId)}
      title={`Jump to parent: ${label}`}
      type="button"
    >
      {content}
    </button>
  );
}
