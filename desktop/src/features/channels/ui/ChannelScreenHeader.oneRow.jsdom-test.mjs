import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

// 11.9 (nested-thread-routing:201): the channel header must stay ONE row in a
// DM, a channel and a forum. A second header row made the floating header
// cover the top of the timeline. Real ChannelScreenHeader, ChatHeader and
// ThreadStatusTabs; only unrelated leaf widgets are stubbed.
const nullStubs = {
  "@/features/messages/pins/ChannelPinnedBar": ["ChannelPinnedBar"],
  "@/features/channel-delivery/ChannelDeliveryControl": [
    "ChannelDeliveryControl",
  ],
  "@/features/channels/ui/ChannelMembersBar": ["ChannelMembersBar"],
  "@/features/channels/ui/ChannelHeaderStatusBadge": [
    "ChannelHeaderStatusBadge",
  ],
  "@/features/agents/ui/OtherSetupAgentMarker": ["AgentManagementMarker"],
  "@/features/user-status/ui/UserNameIndicators": ["UserNameIndicators"],
  "@/features/settings/UpdateIndicator": ["UpdateIndicator"],
  "@/shared/ui/UserAvatar": ["UserAvatar"],
};
const passStubs = {
  "@/features/profile/ui/UserProfilePopover": "UserProfilePopover",
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in nullStubs || specifier in passStubs)
      return {
        shortCircuit: true,
        url: `header-row-test:${encodeURIComponent(specifier)}`,
      };
    if (specifier === "@/features/profile/ui/ProfileAvatarWithStatus")
      return { shortCircuit: true, url: "header-row-test:avatar" };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith("header-row-test:")) return next(url, context);
    const specifier = decodeURIComponent(url.slice("header-row-test:".length));
    let source;
    if (specifier === "avatar")
      source =
        "export const DEFAULT_HOVER_PROFILE_STATUS_GEOMETRY={};export const scaleProfileAvatarStatusGeometry=(g)=>g;export const ProfileAvatarWithStatus=()=>null;";
    else if (specifier in passStubs)
      source = `export const ${passStubs[specifier]}=({children})=>children;`;
    else
      source = nullStubs[specifier]
        .map((name) => `export const ${name}=()=>null;`)
        .join("");
    return { shortCircuit: true, format: "module", source };
  },
});

const { ChannelScreenHeader } = await import("./ChannelScreenHeader.tsx");

let root;
let host;
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const channel = (channelType) => ({
  id: `chan-${channelType}`,
  name: `${channelType}-name`,
  channelType,
  visibility: channelType === "dm" ? "private" : "open",
  isMember: true,
  archivedAt: null,
  description: "",
  topic: null,
  purpose: null,
  memberCount: 2,
  memberPubkeys: [],
  lastMessageAt: null,
  ttlSeconds: null,
  ttlDeadline: null,
});

async function renderHeader(channelType, actionsVariant = "inline") {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      React.createElement(
        QueryClientProvider,
        {
          client: new QueryClient({
            defaultOptions: { queries: { enabled: false, retry: false } },
          }),
        },
        React.createElement(ChannelScreenHeader, {
          activeChannel: channel(channelType),
          activeChannelEphemeralDisplay: null,
          activeChannelTitle: `${channelType} title`,
          actionsVariant,
          activeDmAvatarUrl: null,
          activeDmHeaderParticipants:
            channelType === "dm"
              ? [
                  {
                    pubkey: "a".repeat(64),
                    displayName: "alice",
                    avatarUrl: null,
                    isAgent: false,
                  },
                ]
              : [],
          activeDmPresenceStatus: null,
          currentPubkey: "b".repeat(64),
          onManageChannel: () => {},
          onToggleMembers: () => {},
        }),
      ),
    ),
  );
  return host.querySelector('[data-testid="chat-header"]');
}

for (const channelType of ["dm", "stream", "forum"])
  for (const variant of ["inline", "compact"])
    test(`${channelType} header (${variant}) renders exactly one row`, async () => {
      const header = await renderHeader(channelType, variant);
      assert.ok(header, "chat-header rendered");
      // ChatHeader: the first row is its fixed-height title/actions row; a
      // truthy secondaryActions adds a second row element.
      assert.equal(header.children.length, 1, header.innerHTML.slice(0, 300));
      const tabs = header.querySelector('[data-testid="thread-status-tabs"]');
      if (channelType === "forum") {
        assert.equal(tabs, null);
      } else {
        assert.ok(tabs, "status control present");
        assert.ok(header.children[0].contains(tabs));
      }
    });
