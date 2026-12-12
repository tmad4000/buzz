import { toast } from "sonner";

import {
  type UserMessage,
  toUserMessage,
  type UserMessageContext,
} from "./toUserMessage";

/**
 * Toast a catalogue message: title, then reason + next as the description.
 * Raw text stays off-screen; "Copy details" puts it on the clipboard.
 * Use for off-screen objects; failures on a visible object render inline.
 */
export function toastUserMessage(message: UserMessage) {
  const show =
    message.severity === "info"
      ? toast.info
      : message.severity === "warning"
        ? toast.warning
        : toast.error;
  const details = message.details;
  return show(message.title, {
    description: `${message.reason} ${message.next}`,
    action: details
      ? {
          label: "Copy details",
          onClick: () => {
            void navigator.clipboard?.writeText(details).catch(() => {});
          },
        }
      : undefined,
  });
}

/** Map anything thrown and toast it. */
export function toastError(error: unknown, context: UserMessageContext) {
  return toastUserMessage(toUserMessage(error, context));
}
