import { conversationKey } from "./engine";
import type { OutboxRecord } from "./types";

/** What a pending message may truthfully claim about its delivery. */
export function outboxSendStatus(
  row: OutboxRecord | undefined,
  rows: readonly OutboxRecord[],
): { label: string; reason?: string; canRetry: boolean } {
  // Not an outbox message, or an attempt is in flight right now.
  if (!row || row.state === "sending")
    return { label: "Sending…", canRetry: false };
  if (row.state === "failed")
    return {
      label: row.deliveryUncertain
        ? "Delivery not confirmed"
        : "Could not send",
      reason: row.error,
      canRetry: true,
    };
  if (row.state === "editing")
    return { label: "Editing · not sent", canRetry: false };
  if (row.error)
    return {
      label: row.deliveryUncertain
        ? "Delivery not confirmed · will retry"
        : "Not sent yet · will retry",
      reason: row.error,
      canRetry: true,
    };
  const key = conversationKey(row);
  const blocked = rows.some(
    (other) =>
      other.sequence < row.sequence &&
      !other.accepted &&
      other.state !== "failed" &&
      (other.error || other.state === "editing") &&
      conversationKey(other) === key,
  );
  return blocked
    ? {
        label: "Waiting",
        reason: "An earlier message in this conversation is not sent yet.",
        canRetry: false,
      }
    : { label: "Sending…", canRetry: false };
}
