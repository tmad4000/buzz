import { AlertTriangle, Ban, Info, XCircle } from "lucide-react";

import {
  TEXT_LABEL_MAX_CHIPS,
  type TextLabelSeverity,
  type TimelineTextLabel,
  truncateTextLabel,
} from "@/features/messages/lib/textLabels";
import {
  resolveUserLabel,
  type UserProfileLookup,
} from "@/features/profile/lib/identity";
import { cn } from "@/shared/lib/cn";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";

const SEVERITY: Record<
  TextLabelSeverity,
  { icon: typeof Info; word: string; className: string }
> = {
  info: { icon: Info, word: "Note", className: "text-muted-foreground" },
  warning: {
    icon: AlertTriangle,
    word: "Warning",
    className: "text-amber-700 dark:text-amber-400",
  },
  error: { icon: XCircle, word: "Error", className: "text-destructive" },
  blocked: { icon: Ban, word: "Needs you", className: "text-destructive" },
};

export function textLabelAttribution(
  label: Pick<TimelineTextLabel, "signerPubkey" | "signerRole">,
  currentPubkey: string | undefined,
  profiles: UserProfileLookup | undefined,
) {
  if (label.signerRole === "bridge") return "Bridge";
  if (label.signerRole === "system") return "System";
  return resolveUserLabel({
    pubkey: label.signerPubkey,
    currentPubkey,
    profiles,
  });
}

/**
 * Read-only label chips under a message body, above emoji pills. Rendered as
 * text (never HTML). Viewing never marks anything read; there is no action.
 */
export function MessageTextLabels({
  labels,
  currentPubkey,
  profiles,
}: {
  labels?: readonly TimelineTextLabel[];
  currentPubkey?: string;
  profiles?: UserProfileLookup;
}) {
  if (!labels?.length) return null;
  const shown = labels.slice(-TEXT_LABEL_MAX_CHIPS);
  const hidden = labels.length - shown.length;
  return (
    <ul
      aria-label="Message labels"
      className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5"
      data-testid="message-text-labels"
    >
      {shown.map((label) => {
        const severity = SEVERITY[label.severity];
        const Icon = severity.icon;
        const by = textLabelAttribution(label, currentPubkey, profiles);
        const fullName = `${severity.word}: ${label.text} · ${by}${
          label.reason ? `. ${label.reason}` : ""
        }`;
        return (
          <li key={label.id} className="min-w-0">
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  aria-label={fullName}
                  className="inline-flex h-6 max-w-[24rem] items-center gap-1 rounded-full border border-border/70 bg-muted/40 px-2 text-xs leading-none"
                  data-label-severity={label.severity}
                  data-label-signer-role={label.signerRole}
                  data-testid="message-text-label"
                  role="status"
                >
                  <Icon
                    aria-hidden
                    className={cn("h-3 w-3 shrink-0", severity.className)}
                  />
                  <span
                    aria-hidden
                    className="truncate font-medium text-foreground"
                  >
                    {truncateTextLabel(label.text)}
                  </span>
                  <span aria-hidden className="shrink-0 text-muted-foreground">
                    · {by}
                  </span>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs whitespace-normal break-words">
                {fullName}
              </TooltipContent>
            </Tooltip>
          </li>
        );
      })}
      {hidden > 0 ? (
        <li className="text-xs text-muted-foreground">
          <span aria-hidden>+{hidden}</span>
          <span className="sr-only">{`${hidden} more labels`}</span>
        </li>
      ) : null}
    </ul>
  );
}
