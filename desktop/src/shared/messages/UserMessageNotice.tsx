import { AlertTriangle, Ban, Info, XCircle } from "lucide-react";
import * as React from "react";

import { cn } from "@/shared/lib/cn";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import type { MessageSeverity } from "./catalogue";
import type { UserMessage } from "./toUserMessage";

/** Errors and blocks interrupt (assertive); info and warnings are polite. */
export function severityRole(severity: MessageSeverity): "alert" | "status" {
  return severity === "error" || severity === "blocked" ? "alert" : "status";
}

/** The visible word that pairs with the icon, so meaning is never colour-only. */
export const SEVERITY_WORD: Record<MessageSeverity, string> = {
  info: "Note",
  warning: "Warning",
  error: "Error",
  blocked: "Blocked",
};

const SEVERITY_ICON = {
  info: Info,
  warning: AlertTriangle,
  error: XCircle,
  blocked: Ban,
} as const;

export function SeverityIcon({
  severity,
  className,
}: {
  severity: MessageSeverity;
  className?: string;
}) {
  const Icon = SEVERITY_ICON[severity];
  return (
    <Icon
      aria-hidden="true"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
      data-severity-icon={severity}
    />
  );
}

/**
 * Raw diagnostic text behind a "Details" disclosure with Copy. The only place
 * relay/HTTP/runtime strings may be rendered.
 */
export function UserMessageDetails({
  details,
  className,
}: {
  details: string;
  className?: string;
}) {
  const [copied, setCopied] = React.useState(false);
  return (
    <Popover onOpenChange={(open) => open || setCopied(false)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "shrink-0 font-normal underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
          data-testid="user-message-details-toggle"
        >
          Details
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-2rem)] p-3 text-xs"
        data-testid="user-message-details"
      >
        <p className="mb-1 font-medium text-foreground">Details</p>
        <pre className="max-h-40 select-text overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 font-mono text-2xs text-muted-foreground">
          {details}
        </pre>
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            className="rounded-md border px-2 py-0.5 hover:bg-muted"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(details)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            Copy
          </button>
          <span aria-live="polite" className="text-muted-foreground">
            {copied ? "Copied" : ""}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Inline message at the object it concerns: icon + title (what), reason (why),
 * next step (what to do), and Details. Role follows severity.
 */
export function UserMessageNotice({
  message,
  onDismiss,
  actionSlot,
  className,
  testId,
}: {
  message: UserMessage;
  onDismiss?: () => void;
  /** An app-performable next step (Retry, Reconnect), rendered as a button. */
  actionSlot?: React.ReactNode;
  className?: string;
  testId?: string;
}) {
  const tone =
    message.severity === "error" || message.severity === "blocked"
      ? "bg-destructive/10 text-destructive"
      : "bg-muted/50 text-foreground";
  return (
    <div
      className={cn("rounded-lg px-3 py-2 text-xs", tone, className)}
      data-message-code={message.code}
      data-severity={message.severity}
      data-testid={testId}
      role={severityRole(message.severity)}
    >
      <div className="flex items-start gap-2">
        <SeverityIcon className="mt-0.5" severity={message.severity} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            <span className="sr-only">{SEVERITY_WORD[message.severity]}: </span>
            {message.title}
          </p>
          <p className="text-foreground/80">{message.reason}</p>
          <p className="text-foreground/80">{message.next}</p>
          {actionSlot || message.details || onDismiss ? (
            <div className="mt-1 flex flex-wrap items-center gap-3 text-foreground/80">
              {actionSlot}
              {message.details ? (
                <UserMessageDetails details={message.details} />
              ) : null}
              {onDismiss ? (
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  onClick={onDismiss}
                >
                  Dismiss
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
