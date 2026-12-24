import type { QueryClient } from "@tanstack/react-query";

/**
 * Visit bookkeeping for intent prefetch (sidebar hover / focus), per client.
 *
 * - intent-only: the channel's cached window so far came only from an intent
 *   prefetch. The offline persister does not save such a window while the
 *   channel is unobserved (a saved head stamps the channel visited and
 *   shapes boot hydration).
 * - visited: the channel was opened in this client. Its windows are visit
 *   data from then on, so a later hover never re-marks it intent-only.
 * - untouched: a hover read the channel's saved offline head without
 *   recording a visit; the visit that follows owes that row its touch.
 * - unsaved: opened while its window was intent-only; the persister owes
 *   that window a save even if no refetch follows.
 * - intentLatest: the channel's latest window write came from an intent
 *   prefetch, visited or not. A hover never persists: the offline persister
 *   skips such a window while unobserved, and opening the channel refetches
 *   it so that the visit persists a fresh head (useChannelMessagesQuery).
 * - visitSaveOwed: a visit's window landed and the offline persister has not
 *   saved it yet. A hover inside that debounce does not cancel the save.
 */
type VisitState = {
  intentOnly: Set<string>;
  visited: Set<string>;
  untouched: Set<string>;
  unsaved: Set<string>;
  intentLatest: Set<string>;
  visitSaveOwed: Set<string>;
};
const states = new WeakMap<QueryClient, VisitState>();

function stateFor(queryClient: QueryClient): VisitState {
  let state = states.get(queryClient);
  if (!state) {
    state = {
      intentOnly: new Set(),
      visited: new Set(),
      untouched: new Set(),
      unsaved: new Set(),
      intentLatest: new Set(),
      visitSaveOwed: new Set(),
    };
    states.set(queryClient, state);
  }
  return state;
}

/** A fetched window lands: a visit's window records the visit. */
export function markChannelWindowIntentOnly(
  queryClient: QueryClient,
  channelId: string,
  intentOnlyWindow: boolean,
  { saveOwed = true }: { saveOwed?: boolean } = {},
) {
  const state = stateFor(queryClient);
  if (!intentOnlyWindow) {
    // This write itself reaches the persister.
    state.intentOnly.delete(channelId);
    state.unsaved.delete(channelId);
    state.intentLatest.delete(channelId);
    state.visited.add(channelId);
    // Only owed while the offline persister will save it.
    if (saveOwed) state.visitSaveOwed.add(channelId);
    else state.visitSaveOwed.delete(channelId);
  } else {
    state.intentLatest.add(channelId);
    if (!state.visited.has(channelId)) state.intentOnly.add(channelId);
  }
}

/** The latest window write for the channel came from an intent prefetch. */
export function isChannelWindowLatestIntent(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  return states.get(queryClient)?.intentLatest.has(channelId) ?? false;
}

export function isChannelWindowIntentOnly(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  return states.get(queryClient)?.intentOnly.has(channelId) ?? false;
}

export function isChannelVisited(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  return states.get(queryClient)?.visited.has(channelId) ?? false;
}

export function markChannelHeadUntouched(
  queryClient: QueryClient,
  channelId: string,
) {
  stateFor(queryClient).untouched.add(channelId);
}

/**
 * The channel is opened. Returns whether its saved head was read without a
 * touch (and so still needs one); the debt is cleared either way.
 */
export function recordChannelVisit(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  const state = stateFor(queryClient);
  // Opened over a hover's window (never visited, or visited earlier): the
  // persister owes it a save even if the visit's refetch never lands.
  if (state.intentOnly.delete(channelId) || state.intentLatest.has(channelId))
    state.unsaved.add(channelId);
  state.visited.add(channelId);
  return state.untouched.delete(channelId);
}

/** A write landed while the channel was on screen: its save is owed. */
export function markChannelVisitSaveOwed(
  queryClient: QueryClient,
  channelId: string,
) {
  stateFor(queryClient).visitSaveOwed.add(channelId);
}

/** A visit's save is still owed: a hover must not cancel it. */
export function isChannelVisitSaveOwed(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  const state = states.get(queryClient);
  return (
    (state?.visitSaveOwed.has(channelId) || state?.unsaved.has(channelId)) ??
    false
  );
}

/** Opened over a window that only an intent prefetch had fetched. */
export function isChannelVisitUnsaved(
  queryClient: QueryClient,
  channelId: string,
): boolean {
  const state = states.get(queryClient);
  return (
    (state?.intentOnly.has(channelId) || state?.unsaved.has(channelId)) ?? false
  );
}

export function markChannelVisitSaved(
  queryClient: QueryClient,
  channelId: string,
) {
  const state = states.get(queryClient);
  state?.unsaved.delete(channelId);
  state?.visitSaveOwed.delete(channelId);
}
