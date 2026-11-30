import { useAppNavigation } from "@/app/navigation/useAppNavigation";
import { useUsersBatchQuery } from "@/features/profile/hooks";
import { useChannelPins } from "./channelPins";
import { PinnedBar } from "./PinnedBar";

/** The pinned bar wired to navigation and profiles, for the channel header. */
export function ChannelPinnedBar({
  channel,
  pubkey,
}: {
  channel: string;
  pubkey: string;
}) {
  const { goChannel } = useAppNavigation();
  const { pins } = useChannelPins(channel);
  const people = [
    ...new Set(pins.flatMap((pin) => [pin.message.pubkey, ...pin.signers])),
  ];
  const profiles = useUsersBatchQuery(people, { enabled: people.length > 0 });
  return (
    <PinnedBar
      channel={channel}
      pubkey={pubkey}
      profiles={profiles.data?.profiles}
      onOpen={(messageId, threadRootId) => {
        void goChannel(channel, { messageId, threadRootId, force: true });
      }}
    />
  );
}
