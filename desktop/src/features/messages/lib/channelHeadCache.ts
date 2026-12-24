import { offlineCacheEnabled } from "@/shared/api/offlineCache";
import type { QueryClient } from "@tanstack/react-query";
import {
  loadChannelHeadCache,
  type ChannelHeadScope,
} from "@/shared/api/tauriChannelHeadCache";
import { channelMessagesKey, channelWindowKey } from "./messageQueryKeys";
import { markChannelHeadUntouched } from "./intentOnlyChannelWindows";
import { parseChannelWindowResponse } from "./channelWindowResponse";
import {
  type ChannelWindowStore,
  emptyChannelWindowStore,
  replaceNewestChannelWindow,
} from "./channelWindowStore";
import { reconcileChannelWindowMessages } from "./channelWindowReconciliation";
import type { RelayEvent } from "@/shared/api/types";
const hydrations = new WeakMap<QueryClient, Promise<void>>();
const hydratedChannels = new WeakMap<QueryClient, Set<string>>();
const persistedHydratedChannels = new WeakMap<QueryClient, Set<string>>();
const cacheScopes = new WeakMap<QueryClient, ChannelHeadScope>();
export function isChannelHeadCacheEnabled(): boolean {
  if (offlineCacheEnabled()) return true;
  if (typeof window === "undefined") return false;
  if (import.meta.env?.VITE_BUZZ_CHANNEL_HEAD_CACHE === "off") return false;
  return window.localStorage.getItem("buzz-channel-head-cache") !== "off";
}
export function channelHeadCacheScope(
  queryClient: QueryClient,
): ChannelHeadScope | null {
  return cacheScopes.get(queryClient) ?? null;
}
/**
 * Resolves once persisted heads have been seeded into this client (or
 * immediately when no hydration was started). The channel query awaits this so
 * it never races the cache load with a cold relay fetch, while the rest of the
 * app mounts without waiting on the optional paint cache.
 */
export function channelHeadHydration(queryClient: QueryClient): Promise<void> {
  return hydrations.get(queryClient) ?? Promise.resolve();
}
export function consumeHydratedChannel(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  const channels = hydratedChannels.get(queryClient);
  if (!channels?.delete(channelId)) return false;
  if (channels.size === 0) hydratedChannels.delete(queryClient);
  return true;
}
export function hasPersistedHydratedChannel(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  return persistedHydratedChannels.get(queryClient)?.has(channelId) ?? false;
}
export function hydrateChannelHeads(
  queryClient: QueryClient,
  scope: ChannelHeadScope,
): Promise<void> {
  const hydration = seedChannelHeads(queryClient, scope).catch((error) => {
    console.warn("Failed to hydrate persisted channel heads", error);
  });
  hydrations.set(queryClient, hydration);
  return hydration;
}
/**
 * Load an older cached conversation when navigation opens it. An intent
 * prefetch passes `touch: false`: the head is read for the paint, but the
 * saved row's visit time (boot hydration order, eviction) is left alone.
 */
export async function hydrateChannelHeadForNavigation(
  queryClient: QueryClient,
  channelId: string,
  { touch = true }: { touch?: boolean } = {},
): Promise<void> {
  const scope = cacheScopes.get(queryClient);
  if (scope && !queryClient.getQueryData(channelMessagesKey(channelId)))
    await seedChannelHeads(queryClient, scope, channelId, touch);
}
/** Record a visit on a saved head that a hover read without touching. */
export async function touchChannelHead(
  queryClient: QueryClient,
  channelId: string,
): Promise<void> {
  const scope = cacheScopes.get(queryClient);
  if (!scope || !offlineCacheEnabled()) return;
  await loadChannelHeadCache(scope, 1, channelId).catch((error) =>
    console.warn("Offline head visit failed", error),
  );
}
async function seedChannelHeads(
  queryClient: QueryClient,
  scope: ChannelHeadScope,
  channelId?: string,
  touch = true,
): Promise<void> {
  if (!isChannelHeadCacheEnabled()) return;
  cacheScopes.set(queryClient, scope);
  // A hover reads without touching, visited channel or not (a hover never
  // persists). Marked before the load: the visit that follows, including a
  // click during this load, owes and gives the row its touch.
  if (!touch && channelId) markChannelHeadUntouched(queryClient, channelId);
  const entries = await loadChannelHeadCache(
    scope,
    channelId ? 1 : 12,
    channelId,
    { touch },
  );
  if (cacheScopes.get(queryClient) !== scope) return;
  const hydrated = hydratedChannels.get(queryClient) ?? new Set<string>();
  for (const entry of entries) {
    try {
      const page = parseChannelWindowResponse(
        entry.events,
        entry.channelId,
        null,
      );
      // A bounds-only head has nothing to paint; let it take the cold path so
      // the skeleton holds until the relay answers instead of flashing the
      // empty-channel intro over rows that are still revalidating.
      if (page.rows.length === 0) continue;
      const windowKey = channelWindowKey(entry.channelId);
      if (
        queryClient.getQueryData(["offline-live", entry.channelId]) !==
        undefined
      )
        continue;
      if (offlineCacheEnabled()) {
        queryClient.setQueryData(["offline-snapshot", entry.channelId], {
          savedAt: entry.savedAt,
          source: "cache",
        });
        queryClient.setQueryData(["offline-cached-at", entry.channelId], {
          savedAt: entry.savedAt,
        });
      }
      const messagesKey = channelMessagesKey(entry.channelId);
      // Merge, don't replace: the app mounts while this load is in flight, so
      // the live subscription may already have overlaid events on this store.
      const window = replaceNewestChannelWindow(
        queryClient.getQueryData<ChannelWindowStore>(windowKey) ??
          emptyChannelWindowStore(),
        page,
      );
      const messages = reconcileChannelWindowMessages(
        window,
        queryClient.getQueryData<RelayEvent[]>(messagesKey) ?? [],
      );
      queryClient.setQueryData(windowKey, window, { updatedAt: 0 });
      queryClient.setQueryData(messagesKey, messages, { updatedAt: 0 });
      hydrated.add(entry.channelId);
    } catch (error) {
      console.warn(
        "Ignoring invalid persisted channel head",
        entry.channelId,
        error,
      );
    }
  }
  if (hydrated.size > 0) {
    hydratedChannels.set(queryClient, hydrated);
    persistedHydratedChannels.set(
      queryClient,
      new Set([
        ...(persistedHydratedChannels.get(queryClient) ?? []),
        ...hydrated,
      ]),
    );
  }
}
