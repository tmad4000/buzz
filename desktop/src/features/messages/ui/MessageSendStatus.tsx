import * as React from "react";
import { toast } from "sonner";
import { OutboxContext } from "../outbox/OutboxProvider";
import { outboxLocalKey } from "../outbox/projection";
import { retryOutbox } from "../outbox/runtime";
import { outboxSendStatus } from "../outbox/sendStatus";

/** Delivery state of one pending row, from its durable outbox record. */
export function MessageSendStatus({ messageId }: { messageId: string }) {
  const { rows } = React.useContext(OutboxContext);
  const row = rows.find((value) => outboxLocalKey(value.id) === messageId);
  const { label, reason, canRetry } = outboxSendStatus(row, rows);
  return (
    // Direct siblings of the timestamp: the metadata row owns the layout.
    <>
      <p
        className="font-normal text-muted-foreground/70"
        role="status"
        data-testid="message-send-status"
      >
        {label}
      </p>
      {reason ? (
        <span
          className="min-w-0 max-w-60 truncate font-normal text-muted-foreground/70"
          data-testid="message-send-reason"
          title={reason}
        >
          {reason}
        </span>
      ) : null}
      {row && canRetry ? (
        <button
          type="button"
          aria-label="Retry sending this message"
          className="font-normal text-muted-foreground/70 underline hover:text-foreground"
          onClick={() =>
            void retryOutbox(row.id).catch((error: unknown) =>
              toast.error(
                error instanceof Error ? error.message : String(error),
              ),
            )
          }
        >
          Retry
        </button>
      ) : null}
    </>
  );
}
