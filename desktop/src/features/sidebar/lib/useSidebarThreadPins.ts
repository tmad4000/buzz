import * as React from "react";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useOptionalActiveCommunity } from "@/features/communities/useCommunities";
import {
  type ChannelWindowStore,
  channelWindowThreadSummaries,
} from "@/features/messages/lib/channelWindowStore";
import { channelWindowKey } from "@/features/messages/lib/messageQueryKeys";
import { useIdentityQuery } from "@/shared/api/hooks";
import {
  addSidebarThreadPin,
  MAX_SIDEBAR_THREAD_PINS,
  markSidebarThreadSeen,
  moveSidebarThreadPin,
  observeSidebarThreadCount,
  parseSidebarThreadPins,
  removeSidebarThreadPin,
  renameSidebarThreadPin,
  restoreSidebarThreadPin,
  type SidebarThreadPin,
  sidebarThreadPinsKey,
} from "./sidebarThreadPins";

type Pins = readonly SidebarThreadPin[];
const EMPTY: Pins = Object.freeze([]);

/**
 * One owner per storage key, so every mounted surface (sidebar, menus, thread
 * header, hotkey) sees one list. Each user action is one whole-list write
 * (one atomic persist); a failed write keeps the change in memory for this
 * session, reports it, and is retried by the next write of the full list.
 */
export class SidebarThreadPinStore {
  private pins: Pins;
  private readonly listeners = new Set<() => void>();
  /** In-memory changes that failed to persist; never discarded by a re-read. */
  private unsaved = false;
  readonly key: string;
  constructor(key: string) {
    this.key = key;
    this.pins = this.read();
  }
  private read(): Pins {
    try {
      return parseSidebarThreadPins(localStorage.getItem(this.key));
    } catch {
      return EMPTY;
    }
  }
  private emit() {
    for (const listener of this.listeners) listener();
  }
  private onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== this.key) return;
    this.pins = this.read();
    this.emit();
  };
  getSnapshot = () => this.pins;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      window.addEventListener("storage", this.onStorage);
      if (!this.unsaved) this.pins = this.read();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0)
        window.removeEventListener("storage", this.onStorage);
    };
  };
  /** Returns false when the change could not be persisted (kept for this session). */
  update = (change: (pins: Pins) => Pins): boolean => {
    const next = change(this.pins);
    if (next === this.pins) return true;
    this.pins = next;
    let saved = true;
    try {
      localStorage.setItem(this.key, JSON.stringify(next));
    } catch {
      saved = false;
    }
    this.unsaved = !saved;
    this.emit();
    return saved;
  };
}

const stores = new Map<string, SidebarThreadPinStore>();
function storeFor(key: string) {
  let store = stores.get(key);
  if (!store) {
    store = new SidebarThreadPinStore(key);
    stores.set(key, store);
  }
  return store;
}
const noopSubscribe = () => () => {};
const emptySnapshot = () => EMPTY;

/**
 * The thread's descendant count from the cached channel window: its relay
 * summary, 0 for a relay page row with no summary, otherwise null (unknown).
 */
export function cachedThreadDescendantCount(
  queryClient: QueryClient,
  channelId: string,
  rootId: string,
): number | null {
  const store = queryClient.getQueryData<ChannelWindowStore>(
    channelWindowKey(channelId),
  );
  if (!store) return null;
  const summary = channelWindowThreadSummaries(store).get(rootId);
  if (summary) return summary.descendantCount;
  // Only an authoritative relay page row proves "no replies yet"; a live-only
  // root without a summary is unknown, so it cannot lower the baseline.
  const inPage = store.pages.some((page) =>
    page.rows.some((row) => row.event.id === rootId),
  );
  return inPage ? 0 : null;
}

/** Reports a failed save once; returns whether the change was saved. */
function reportUnsaved(saved: boolean) {
  if (!saved)
    toast.error("Couldn't save pinned threads on this device", {
      id: "sidebar-thread-pins-unsaved",
    });
  return saved;
}

export function useSidebarThreadPins() {
  const community = useOptionalActiveCommunity();
  const identity = useIdentityQuery().data?.pubkey;
  const queryClient = useQueryClient();
  const key =
    community?.relayUrl && identity
      ? sidebarThreadPinsKey(community.relayUrl, identity)
      : null;
  const store = React.useMemo(() => (key ? storeFor(key) : null), [key]);
  const pins = React.useSyncExternalStore(
    store?.subscribe ?? noopSubscribe,
    store?.getSnapshot ?? emptySnapshot,
    store?.getSnapshot ?? emptySnapshot,
  );

  const pin = React.useCallback(
    (input: { id: string; channelId: string; title: string }) => {
      if (!store) return false;
      if (store.getSnapshot().length >= MAX_SIDEBAR_THREAD_PINS) {
        toast.error(`You can pin up to ${MAX_SIDEBAR_THREAD_PINS} threads`);
        return false;
      }
      const known = cachedThreadDescendantCount(
        queryClient,
        input.channelId,
        input.id,
      );
      const saved = reportUnsaved(
        store.update((current) =>
          addSidebarThreadPin(current, { ...input, known }),
        ),
      );
      return saved && store.getSnapshot().some((item) => item.id === input.id);
    },
    [queryClient, store],
  );
  const unpin = React.useCallback(
    (id: string) =>
      reportUnsaved(
        store?.update((current) => removeSidebarThreadPin(current, id)) ?? true,
      ),
    [store],
  );
  const restore = React.useCallback(
    (pin: SidebarThreadPin, index: number) =>
      reportUnsaved(
        store?.update((current) =>
          restoreSidebarThreadPin(current, pin, index),
        ) ?? true,
      ),
    [store],
  );
  const rename = React.useCallback(
    (id: string, title: string) =>
      reportUnsaved(
        store?.update((current) =>
          renameSidebarThreadPin(current, id, title),
        ) ?? true,
      ),
    [store],
  );
  const move = React.useCallback(
    (id: string, toIndex: number) =>
      reportUnsaved(
        store?.update((current) =>
          moveSidebarThreadPin(current, id, toIndex),
        ) ?? true,
      ),
    [store],
  );
  // Count bookkeeping is not a user action: no toast, best-effort persist.
  const observe = React.useCallback(
    (id: string, descendantCount: number, open: boolean, live: boolean) => {
      store?.update((current) =>
        observeSidebarThreadCount(current, id, descendantCount, open, live),
      );
    },
    [store],
  );
  const markSeen = React.useCallback(
    (id: string) => {
      store?.update((current) => markSidebarThreadSeen(current, id));
    },
    [store],
  );
  const isPinned = React.useCallback(
    (id: string) => pins.some((item) => item.id === id),
    [pins],
  );

  return {
    available: store !== null,
    pins,
    pin,
    unpin,
    restore,
    rename,
    move,
    observe,
    markSeen,
    isPinned,
  };
}
