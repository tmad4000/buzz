import { Check, ListEnd, TriangleAlert, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import {
  DELIVERY_LABEL,
  DELIVERY_MODES,
  type DeliveryMode,
  type DeliveryView,
} from "./model";
import { useChannelDelivery } from "./useChannelDelivery";

const ICON = { steer: Zap, queue: ListEnd } as const;
const DETAIL: Record<DeliveryMode, string> = {
  steer:
    "Paseo reads new messages during its current turn and starts them in parallel.",
  queue: "New messages wait until Paseo finishes what is ahead of them.",
};
const time = (at: number) =>
  new Date(at * 1000).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

export function deliveryStatus(view: DeliveryView): string {
  if (view.kind === "hidden") return "";
  if (view.kind === "unknown")
    return "Paseo hasn’t reported this channel’s mode.";
  const mode = DELIVERY_LABEL[view.mode];
  const wanted = view.requested ? DELIVERY_LABEL[view.requested] : "";
  switch (view.kind) {
    case "confirmed":
      return `Confirmed by Paseo at ${time(view.at)}.`;
    case "stale":
      return `Last confirmed at ${time(view.at)}. The current mode may differ.`;
    case "pending":
      return `Waiting for Paseo to switch to ${wanted}. New messages still use ${mode}.`;
    case "unconfirmed":
      return `Paseo hasn’t confirmed ${wanted}. Last confirmed ${mode} at ${time(view.at)}.`;
    case "rejected":
      return `Paseo couldn’t switch to ${wanted}. Still using ${mode}.`;
  }
}

export function ChannelDeliveryControl({
  channelId,
  currentPubkey,
}: {
  channelId: string;
  currentPubkey?: string;
}) {
  const { view, busy, request } = useChannelDelivery(channelId, currentPubkey);
  return (
    <ChannelDeliveryMenu
      busy={busy}
      view={view}
      onChange={(mode) => {
        void request(mode).catch((error: unknown) => {
          toast.error(
            error instanceof Error
              ? error.message
              : "The delivery change was not sent.",
          );
        });
      }}
    />
  );
}

export function ChannelDeliveryMenu({
  view,
  busy,
  onChange,
}: {
  view: DeliveryView;
  busy: boolean;
  onChange: (mode: DeliveryMode) => void;
}) {
  if (view.kind === "hidden") return null;
  const known = view.kind !== "unknown";
  const doubtful = ["unknown", "stale", "unconfirmed", "rejected"].includes(
    view.kind,
  );
  const Icon = known ? ICON[view.mode] : TriangleAlert;
  const status = deliveryStatus(view);
  const label = known ? DELIVERY_LABEL[view.mode] : "Delivery unknown";
  const pending = busy || view.kind === "pending";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={`Delivery: ${label}. ${status}`}
          className="shrink-0 gap-1.5 text-xs"
          data-delivery-state={view.kind}
          data-testid="channel-delivery-control"
          size="sm"
          title={status}
          type="button"
          variant="outline"
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
          {pending ? (
            <span className="text-muted-foreground">
              {known && view.requested
                ? `→ ${DELIVERY_LABEL[view.requested]}…`
                : "Sending…"}
            </span>
          ) : doubtful && known ? (
            <TriangleAlert className="h-3.5 w-3.5 text-muted-foreground" />
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>New messages to Paseo</DropdownMenuLabel>
        {DELIVERY_MODES.map((mode) => {
          const ModeIcon = ICON[mode];
          // While a change is in flight the other choice stays available, so
          // Jacob can take it back.
          const chosen = known && (view.requested ?? view.mode) === mode;
          return (
            <DropdownMenuItem
              aria-checked={known && view.mode === mode}
              className="items-start gap-2.5"
              disabled={!known || !view.changeable || busy}
              key={mode}
              role="menuitemradio"
              onSelect={() => {
                if (
                  known &&
                  (!chosen ||
                    view.kind === "unconfirmed" ||
                    view.kind === "rejected")
                )
                  onChange(mode);
              }}
            >
              <ModeIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {DELIVERY_LABEL[mode]}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {DETAIL[mode]}
                </span>
              </span>
              {known && view.mode === mode ? (
                <Check
                  aria-label="Current mode"
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
              ) : null}
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <p
          aria-live="polite"
          className="px-2 py-1.5 text-xs text-muted-foreground"
        >
          {status}
          {known && !view.changeable
            ? " This channel’s agent only supports Queue."
            : ""}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
