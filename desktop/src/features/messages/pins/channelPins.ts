import * as React from "react";
import { relayClient } from "@/shared/api/relayClient";
import type { RelayEvent } from "@/shared/api/types";
import { isPinOperation, PIN_KIND, pinGroups, targetId } from "./model";
import { fetchPinHistory, setMessagePin } from "./service";

const REFRESH_MS = 60_000;
const SETTLE_MS = 100;

export type ChannelPin = {
  message: RelayEvent;
  content: string;
  signers: string[];
  pinnedAt: number;
};
export type ChannelPins = {
  /** Pinned messages that can be shown, newest pin first. */
  pins: ChannelPin[];
  /** Signers per pinned target, including messages not (yet) loaded. */
  signers: ReadonlyMap<string, readonly string[]>;
  error: string;
  /** False until history has loaded, so an unknown state is not "unpinned". */
  ready: boolean;
};
const EMPTY: ChannelPins = {
  pins: [],
  signers: new Map(),
  error: "",
  ready: false,
};

async function fetchMessages(channel: string, ids: string[]) {
  if (!ids.length) return [];
  const roots = await relayClient.fetchEvents({
    ids,
    kinds: [9, 40002, 40008, 45001, 45003],
    limit: 500,
    "#h": [channel],
  });
  const [deleted, ...edits] = await Promise.all([
    relayClient.fetchEvents({
      kinds: [5, 9005],
      "#h": [channel],
      "#e": ids,
      limit: 500,
    }),
    ...roots.map((root) =>
      relayClient.fetchEvents({
        kinds: [40003],
        authors: [root.pubkey],
        "#h": [channel],
        "#e": [root.id],
        limit: 1,
      }),
    ),
  ]);
  return roots
    .filter(
      (root) =>
        !deleted.some(
          (d) =>
            targetId(d) === root.id &&
            (d.kind === 9005 || d.pubkey === root.pubkey),
        ),
    )
    .map((root) => {
      const edit = edits
        .flat()
        .filter((e) => e.pubkey === root.pubkey && targetId(e) === root.id)
        .sort(
          (a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id),
        )[0];
      return { message: root, content: edit?.content ?? root.content };
    });
}

/** Live pin set for one channel, shared by every mounted reader. */
class ChannelPinsStore {
  snapshot = EMPTY;
  private readonly listeners = new Set<() => void>();
  private readonly events = new Map<string, RelayEvent>();
  private messages = new Map<
    string,
    { message: RelayEvent; content: string }
  >();
  private session: AbortController | null = null;
  private stops: (() => void)[] = [];
  private stopAux: (() => void) | undefined;
  private watched = "";
  private loading = false;
  private again = false;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private error = "";
  /** Kept until history loads, so missing pins never look like none. */
  private historyError = "";
  private liveFailed = false;
  private ready = false;

  private readonly channel: string;
  private readonly onIdle: () => void;

  constructor(channel: string, onIdle: () => void) {
    this.channel = channel;
    this.onIdle = onIdle;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (!this.session) this.start();
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.stop();
    };
  };

  private start() {
    const session = new AbortController();
    this.session = session;
    this.loadHistory(session);
    this.subscribeLive(session);
    const timer = setInterval(() => {
      if (this.liveFailed) this.subscribeLive(session);
      if (this.historyError) this.loadHistory(session);
      this.refresh();
    }, REFRESH_MS);
    this.stops.push(() => clearInterval(timer));
  }

  private subscribeLive(session: AbortController) {
    this.liveFailed = false;
    relayClient
      .subscribeLive(
        { kinds: [PIN_KIND], limit: 500, "#h": [this.channel] },
        (event) => {
          if (!session.signal.aborted) this.receive([event]);
        },
        undefined,
        undefined,
        session.signal,
      )
      .then((stop) => {
        if (session.signal.aborted) stop();
        else this.stops.push(stop);
      })
      .catch((e) => {
        this.liveFailed = true;
        this.fail(session, e);
      });
  }

  private loadHistory(session: AbortController) {
    fetchPinHistory(this.channel)
      .then((history) => {
        if (session.signal.aborted) return;
        this.historyError = "";
        this.ready = true;
        this.receive(history);
      })
      .catch((e) => {
        if (session.signal.aborted) return;
        this.historyError = String(e);
        this.publish();
      });
  }

  private stop() {
    this.session?.abort();
    this.session = null;
    clearTimeout(this.settle);
    for (const stop of this.stops.splice(0)) stop();
    this.stopAux?.();
    this.onIdle();
  }

  receive(events: RelayEvent[]) {
    for (const event of events)
      if (isPinOperation(event)) this.events.set(event.id, event);
    this.publish();
    this.refresh();
  }

  private fail(session: AbortController, e: unknown) {
    if (session.signal.aborted) return;
    this.error = String(e);
    this.publish();
  }

  private refresh() {
    const session = this.session;
    if (!session) return;
    if (this.loading) {
      this.again = true;
      return;
    }
    this.loading = true;
    const ids = pinGroups([...this.events.values()], this.channel)
      .map((group) => group.target)
      .sort();
    this.watch(session, ids);
    fetchMessages(this.channel, ids)
      .then((messages) => {
        if (session.signal.aborted) return;
        this.messages = new Map(messages.map((m) => [m.message.id, m]));
        if (!this.liveFailed) this.error = "";
        this.publish();
      })
      .catch((e) => this.fail(session, e))
      .finally(() => {
        this.loading = false;
        if (!this.again) return;
        this.again = false;
        this.refresh();
      });
  }

  /** Edits and deletions of pinned messages refresh the bar as they happen. */
  private watch(session: AbortController, ids: string[]) {
    const key = ids.join(",");
    if (key === this.watched) return;
    this.watched = key;
    this.stopAux?.();
    this.stopAux = undefined;
    if (!ids.length) return;
    relayClient
      .subscribeLive(
        {
          kinds: [5, 9005, 40003],
          "#h": [this.channel],
          "#e": ids,
          limit: 1,
        },
        () => {
          clearTimeout(this.settle);
          this.settle = setTimeout(() => this.refresh(), SETTLE_MS);
        },
        undefined,
        undefined,
        session.signal,
      )
      .then((stop) => {
        if (session.signal.aborted || this.watched !== key) stop();
        else this.stopAux = stop;
      })
      // The periodic refresh still covers edits when this is unavailable.
      .catch(() => {});
  }

  private publish() {
    const groups = pinGroups([...this.events.values()], this.channel);
    this.snapshot = {
      error: this.historyError || this.error,
      ready: this.ready,
      signers: new Map(groups.map((g) => [g.target, g.signers])),
      pins: groups.flatMap((group) => {
        const message = this.messages.get(group.target);
        return message ? [{ ...message, ...group }] : [];
      }),
    };
    for (const listener of this.listeners) listener();
  }
}

const stores = new Map<string, ChannelPinsStore>();

function storeFor(channel: string) {
  const existing = stores.get(channel);
  if (existing) return existing;
  const store: ChannelPinsStore = new ChannelPinsStore(channel, () => {
    if (stores.get(channel) === store) stores.delete(channel);
  });
  stores.set(channel, store);
  return store;
}

/** The channel's one pin set: header bar, message menu, and a channel Stream. */
export function useChannelPins(channel: string): ChannelPins {
  const subscribe = React.useCallback(
    (listener: () => void) => storeFor(channel).subscribe(listener),
    [channel],
  );
  const snapshot = React.useCallback(
    () => stores.get(channel)?.snapshot ?? EMPTY,
    [channel],
  );
  return React.useSyncExternalStore(subscribe, snapshot);
}

/** Writes our own pin and shows it without waiting for the relay echo. */
export async function updateChannelPin(
  channel: string,
  id: string,
  pinned: boolean,
) {
  const event = await setMessagePin(channel, id, pinned);
  stores.get(channel)?.receive([event]);
}
