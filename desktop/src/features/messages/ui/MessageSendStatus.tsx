import * as React from "react";
import {
  SeverityIcon,
  UserMessageDetails,
} from "@/shared/messages/UserMessageNotice";
import { toastError } from "@/shared/messages/toastUserMessage";
import { OutboxContext } from "../outbox/OutboxProvider";
import { outboxLocalKey } from "../outbox/projection";
import { retryOutbox } from "../outbox/runtime";
import { outboxSendStatus } from "../outbox/sendStatus";

/** Delivery state of one pending row, from its durable outbox record. */
export function MessageSendStatus({ messageId }: { messageId: string }) {
  const { rows } = React.useContext(OutboxContext);
  const row = rows.find((value) => outboxLocalKey(value.id) === messageId);
  const { label, reason, message, canRetry } = outboxSendStatus(row, rows);
  const failed = row?.state === "failed" ? message : undefined;
  return (
    // Direct siblings of the timestamp: the metadata row owns the layout.
    // The one polite status node also speaks the reason, so a refusal is
    // announced once when its label changes, not again when the row remounts
    // (scroll, virtualization, channel switch) as an alert would be.
    <>
      <p
        className="font-normal text-muted-foreground/70"
        role="status"
        data-testid="message-send-status"
      >
        {label}
        {reason ? <span className="sr-only">. {reason}</span> : null}
      </p>
      {reason ? (
        <span
          className="inline-flex min-w-0 max-w-[32rem] items-start gap-1 whitespace-normal break-words font-normal text-muted-foreground/70"
          data-message-code={message?.code}
          data-testid="message-send-reason"
          aria-hidden="true"
        >
          {failed ? (
            <SeverityIcon
              className="mt-0.5 h-3 w-3 text-destructive"
              severity={failed.severity}
            />
          ) : null}
          <span>{reason}</span>
        </span>
      ) : null}
      {message?.details ? (
        <UserMessageDetails
          className="text-muted-foreground/70"
          details={message.details}
        />
      ) : null}
      {row && canRetry ? (
        <button
          type="button"
          aria-label="Retry sending this message"
          className="font-normal text-muted-foreground/70 underline hover:text-foreground"
          onClick={() =>
            void retryOutbox(row.id).catch((error: unknown) =>
              toastError(error, { area: "send" }),
            )
          }
        >
          Retry
        </button>
      ) : null}
    </>
  );
}
