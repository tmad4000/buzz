import * as React from "react";

import { useRouter } from "@tanstack/react-router";
import {
  loadCommunitySpot,
  saveCommunitySpot,
} from "@/features/communities/communityNavigationStorage";
import {
  armSpotAnchor,
  beginSpotScope,
  decideSpotRestore,
  isSpotFrozen,
  isSpotScopeSettled,
  setActiveSpotScope,
  type SpotRoute,
  spotForRoute,
} from "@/features/communities/launchSpot";

// Any navigation away from the boot Home before the first restore is explicit
// (deep link, notification tap, click) and wins over the remembered spot.
// Native deep links drain asynchronously after AppShell's effects, so the
// watch installed by the first mount sees them.
let explicitNavigationSinceBoot = false;
let firstScopeHandled = false;

function stringParam(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

type GoChannel = (
  channelId: string,
  options?: { replace?: boolean; thread?: string },
) => unknown;

/**
 * Persists the account's current channel/DM + open thread on every route
 * change, and restores it once per account scope after relaunch, update,
 * crash or community/account switch.
 */
export function useLaunchSpotRestore({
  channelsReady,
  communityId,
  goChannel,
  isChannelAvailable,
  pubkey,
  search,
  selectedChannelId,
  selectedView,
}: {
  channelsReady: boolean;
  communityId: string | null | undefined;
  goChannel: GoChannel;
  isChannelAvailable: (channelId: string) => boolean;
  pubkey: string | null | undefined;
  search: unknown;
  selectedChannelId: string | null;
  selectedView: string;
}) {
  const params = (search ?? {}) as Record<string, unknown>;
  const route: SpotRoute = {
    view: selectedView,
    channelId: selectedChannelId,
    threadId: stringParam(params.thread),
    messageId: stringParam(params.messageId),
  };
  const router = useRouter();
  const pendingRef = React.useRef<SpotRoute | null>(null);
  // After a later activation (community switch, identity change) the landing
  // route can be carried over from the outgoing account; it is only saved
  // once the user navigates away from it.
  const carriedRouteRef = React.useRef<SpotRoute | null>(null);
  const routeRef = React.useRef(route);
  routeRef.current = route;
  const availableRef = React.useRef(isChannelAvailable);
  availableRef.current = isChannelAvailable;

  React.useEffect(() => {
    if (firstScopeHandled) return;
    const unsubscribe = router.history.subscribe(() => {
      if (!firstScopeHandled && router.history.location.pathname !== "/") {
        explicitNavigationSinceBoot = true;
      }
    });
    return unsubscribe;
  }, [router]);

  React.useEffect(() => {
    setActiveSpotScope(communityId ?? null, pubkey ?? null);
  }, [communityId, pubkey]);

  React.useEffect(() => {
    if (!communityId || !pubkey || !channelsReady) return;
    if (!beginSpotScope(communityId, pubkey)) return;
    const isBootScope = !firstScopeHandled;
    firstScopeHandled = true;
    const current = routeRef.current;
    carriedRouteRef.current = isBootScope ? null : current;
    const decision = decideSpotRestore({
      explicitNavigation: isBootScope && explicitNavigationSinceBoot,
      isChannelAvailable: availableRef.current,
      route: current,
      spot: loadCommunitySpot(communityId, pubkey),
    });
    if (decision.kind === "forget") {
      // The channel list may still be an unvalidated startup cache: land on
      // Home without rewriting what was remembered.
      armSpotAnchor(communityId, pubkey, null);
      return;
    }
    // A community/account switch lands through the existing switch path,
    // which owns channel selection and live validation. Here only the open
    // thread is added back when that path already landed on the same channel.
    if (
      !isBootScope &&
      decision.kind === "navigate" &&
      current.view !== "channel"
    ) {
      armSpotAnchor(communityId, pubkey, null);
      return;
    }
    armSpotAnchor(communityId, pubkey, decision.anchorChannelId);
    if (decision.kind === "navigate") {
      pendingRef.current = current;
      void goChannel(decision.channelId, {
        replace: true,
        ...(decision.threadId ? { thread: decision.threadId } : {}),
      });
    }
  }, [channelsReady, communityId, goChannel, pubkey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-runs on the saved route fields; the full route is read through routeRef
  React.useEffect(() => {
    if (!communityId || !pubkey || !isSpotScopeSettled(communityId, pubkey)) {
      return;
    }
    const route = routeRef.current;
    const pending = pendingRef.current;
    if (pending) {
      // Hold the remembered spot until the restore navigation lands (or any
      // other navigation replaces the pre-restore route).
      if (
        pending.view === route.view &&
        pending.channelId === route.channelId &&
        pending.threadId === route.threadId
      ) {
        return;
      }
      pendingRef.current = null;
    }
    const carried = carriedRouteRef.current;
    if (carried) {
      if (
        carried.view === route.view &&
        carried.channelId === route.channelId &&
        carried.threadId === route.threadId
      ) {
        return;
      }
      carriedRouteRef.current = null;
    }
    if (isSpotFrozen(communityId, pubkey, route.view)) return;
    const destination = spotForRoute(route);
    if (destination) saveCommunitySpot(communityId, pubkey, destination);
  }, [
    channelsReady,
    communityId,
    pubkey,
    route.view,
    route.channelId,
    route.threadId,
  ]);
}
