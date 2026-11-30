import { cn } from "@/shared/lib/cn";

/**
 * Non-colour cue for agent senders, shown beside the name wherever a message
 * author is listed (timeline, threads, inbox). Real text, so screen readers
 * read "Agent" with the name; the outline keeps it quiet next to the author.
 * Measured in the Buzz light/dark themes: 14.7:1 / 13.7:1 text contrast.
 */
export function AgentNameLabel({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 select-none items-center self-center rounded-[4px] border border-border px-1 text-2xs font-medium uppercase leading-4 tracking-[0.04em] text-muted-foreground",
        className,
      )}
      data-testid="agent-name-label"
    >
      Agent
    </span>
  );
}
