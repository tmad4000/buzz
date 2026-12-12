import { Pin, PinOff } from "lucide-react";
import { toast } from "sonner";
import { toastError } from "@/shared/messages/toastUserMessage";
import { useIdentityQuery } from "@/shared/api/hooks";
import { DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { updateChannelPin, useChannelPins } from "./channelPins";

/** Mounted only while a message menu is open. */
export function PinMenuItem({
  channel,
  messageId,
  disabled,
}: {
  channel: string;
  messageId: string;
  disabled: boolean;
}) {
  const { signers, ready, error } = useChannelPins(channel);
  const me = useIdentityQuery().data?.pubkey;
  const current = signers.get(messageId) ?? [];
  const pinned = me !== undefined && current.includes(me);
  const others = current.some((signer) => signer !== me);
  return (
    <DropdownMenuItem
      data-testid={`pin-message-${messageId}`}
      disabled={disabled || (!ready && !error)}
      title={disabled ? "Needs a connection" : undefined}
      onSelect={() => {
        void updateChannelPin(channel, messageId, !pinned)
          .then(() =>
            toast.success(
              !pinned
                ? "Pinned to channel"
                : others
                  ? "Your pin was removed. Someone else still pins this."
                  : "Unpinned",
            ),
          )
          .catch((e) => toastError(e, { area: pinned ? "unpin" : "pin" }));
      }}
    >
      {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
      {pinned ? "Unpin" : "Pin to channel"}
    </DropdownMenuItem>
  );
}
