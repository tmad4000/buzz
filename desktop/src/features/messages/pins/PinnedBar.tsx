import { ChevronDown, Pin, PinOff } from "lucide-react";
import * as React from "react";
import { toastError } from "@/shared/messages/toastUserMessage";
import { formatRelativeTime } from "@/features/forum/lib/time";
import {
  isBroadcastReply,
  getThreadReference,
} from "@/features/messages/lib/threading";
import {
  resolveUserLabel,
  type UserProfileLookup,
} from "@/features/profile/lib/identity";
import { cn } from "@/shared/lib/cn";
import {
  type ChannelPin,
  updateChannelPin,
  useChannelPins,
} from "./channelPins";
import { pinPreview } from "./model";

type Open = (id: string, threadRootId: string | null) => void;

/** Thread a pinned reply opens in; null when it sits in the timeline. */
function threadRoot(pin: ChannelPin) {
  return isBroadcastReply(pin.message.tags)
    ? null
    : getThreadReference(pin.message.tags).rootId;
}

function UnpinButton({ channel, pin }: { channel: string; pin: ChannelPin }) {
  return (
    <button
      type="button"
      aria-label="Unpin"
      title="Unpin"
      className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      onClick={() => {
        void updateChannelPin(channel, pin.message.id, false).catch((e) =>
          toastError(e, { area: "unpin" }),
        );
      }}
    >
      <PinOff className="h-4 w-4" />
    </button>
  );
}

/** Every pin, newest first. Also usable at the top of a channel Stream. */
export function PinnedList({
  channel,
  pins,
  pubkey,
  profiles,
  onOpen,
}: {
  channel: string;
  pins: ChannelPin[];
  pubkey: string;
  profiles?: UserProfileLookup;
  onOpen: Open;
}) {
  const label = (key: string) =>
    resolveUserLabel({ pubkey: key, currentPubkey: pubkey, profiles });
  return (
    <ul>
      {pins.map((pin) => (
        <li key={pin.message.id} className="flex items-center gap-2">
          <button
            type="button"
            className="min-w-0 flex-1 rounded-md px-2 py-1 text-left hover:bg-muted"
            onClick={() => onOpen(pin.message.id, threadRoot(pin))}
            title={pin.content}
          >
            <span className="block truncate">{pinPreview(pin.content)}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {[
                label(pin.message.pubkey),
                threadRoot(pin) ? "in thread" : null,
                `pinned by ${label(pin.signers[0])}${pin.signers.length > 1 ? ` +${pin.signers.length - 1}` : ""}`,
                formatRelativeTime(pin.pinnedAt),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </button>
          {pin.signers.includes(pubkey) ? (
            <UnpinButton channel={channel} pin={pin} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** One row under the channel header: the newest pin, and all of them on demand. */
export function PinnedBar({
  channel,
  pubkey,
  profiles,
  onOpen,
}: {
  channel: string;
  pubkey: string;
  profiles?: UserProfileLookup;
  onOpen: Open;
}) {
  const { pins, error } = useChannelPins(channel);
  const [expanded, setExpanded] = React.useState(false);
  const listId = React.useId();
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  const newest = pins[0];
  if (!newest && !error) return null;
  const showList = expanded && pins.length > 1;
  return (
    <aside
      aria-label="Pinned messages"
      className="pointer-events-auto relative border-y border-border/60 px-5 py-1 text-sm"
      data-testid="pinned-bar"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !showList) return;
        event.stopPropagation();
        setExpanded(false);
        toggleRef.current?.focus();
      }}
    >
      {error ? (
        <p role="status" title={error}>
          Pins could not be refreshed
        </p>
      ) : null}
      {newest ? (
        <div className="flex items-center gap-2">
          <Pin className="h-4 w-4 shrink-0 text-muted-foreground" />
          <button
            type="button"
            className="min-w-0 flex-1 truncate rounded-md py-1 text-left hover:underline"
            onClick={() => onOpen(newest.message.id, threadRoot(newest))}
            title={newest.content}
          >
            {pinPreview(newest.content)}
          </button>
          {pins.length > 1 ? (
            <button
              ref={toggleRef}
              type="button"
              aria-controls={listId}
              aria-expanded={showList}
              className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => setExpanded((value) => !value)}
            >
              {pins.length} pins
              <ChevronDown
                className={cn("h-3.5 w-3.5", showList && "rotate-180")}
              />
            </button>
          ) : newest.signers.includes(pubkey) ? (
            <UnpinButton channel={channel} pin={newest} />
          ) : null}
        </div>
      ) : null}
      <div
        id={listId}
        hidden={!showList}
        className="absolute inset-x-0 top-full max-h-[40vh] overflow-y-auto border-b border-border/60 bg-background px-5 py-1 shadow-md"
      >
        {showList ? (
          <PinnedList
            channel={channel}
            pins={pins}
            pubkey={pubkey}
            profiles={profiles}
            onOpen={(id, root) => {
              setExpanded(false);
              onOpen(id, root);
            }}
          />
        ) : null}
      </div>
    </aside>
  );
}
