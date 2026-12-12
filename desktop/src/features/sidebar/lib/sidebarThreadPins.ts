/**
 * Personal "Threads" sidebar pins: local, per community + identity. A pin is a
 * reference to an existing thread (root event id + its channel); unpinning or
 * renaming never touches the thread itself. Counts are descendant counts from
 * the relay thread summary (kind 39005); `seen` only advances when the user
 * has the thread open, so the sidebar never marks anything read on its own.
 */
export type SidebarThreadPin = {
  /** Thread root event id. */
  id: string;
  channelId: string;
  /** Default title: the root's first line when it was pinned. */
  title: string;
  /** Personal rename; absent means "use the default title". */
  customTitle?: string;
  /** Descendant count the last time the thread was open (null = unknown). */
  seen: number | null;
  /** Latest descendant count observed from a relay summary (null = unknown). */
  known: number | null;
};

export const MAX_SIDEBAR_THREAD_PINS = 50;
const MAX_ID_LENGTH = 128;
export const MAX_THREAD_PIN_TITLE_LENGTH = 240;
const FALLBACK_TITLE = "Thread";

export function sidebarThreadPinsKey(community: string, identity: string) {
  return `buzz.sidebarThreads.v1:${encodeURIComponent(community)}:${encodeURIComponent(identity)}`;
}

/** A pinnable reference: a delivered event id, never an optimistic row. */
export function isPinnableThreadId(id: string) {
  return (
    id.length > 0 && id.length <= MAX_ID_LENGTH && !id.startsWith("optimistic-")
  );
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function clampTitle(value: string) {
  return value.length > MAX_THREAD_PIN_TITLE_LENGTH
    ? `${value.slice(0, MAX_THREAD_PIN_TITLE_LENGTH - 1)}…`
    : value;
}

/** The root's first non-empty line, without leading Markdown block markers. */
export function threadPinTitleFromBody(body: string): string {
  for (const raw of body.split("\n")) {
    const line = raw
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)*/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (line) return clampTitle(line);
  }
  return FALLBACK_TITLE;
}

/** Read bounded references; anything malformed is dropped, never repaired into a pin. */
export function parseSidebarThreadPins(raw: string | null): SidebarThreadPin[] {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const pins: SidebarThreadPin[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (pins.length >= MAX_SIDEBAR_THREAD_PINS) break;
    if (!item || typeof item !== "object") continue;
    const { id, channelId, title, customTitle } = item as Record<
      string,
      unknown
    >;
    if (
      typeof id !== "string" ||
      !isPinnableThreadId(id) ||
      ids.has(id) ||
      typeof channelId !== "string" ||
      !channelId ||
      channelId.length > MAX_ID_LENGTH ||
      typeof title !== "string" ||
      title.length > MAX_THREAD_PIN_TITLE_LENGTH
    )
      continue;
    const pin: SidebarThreadPin = {
      id,
      channelId,
      title: title || FALLBACK_TITLE,
      seen: count((item as Record<string, unknown>).seen),
      known: count((item as Record<string, unknown>).known),
    };
    if (
      typeof customTitle === "string" &&
      customTitle.trim() &&
      customTitle.length <= MAX_THREAD_PIN_TITLE_LENGTH
    )
      pin.customTitle = customTitle;
    ids.add(id);
    pins.push(pin);
  }
  return pins;
}

export function threadPinDisplayTitle(pin: SidebarThreadPin) {
  return pin.customTitle ?? pin.title;
}

/** New replies since the thread was last open; 0 while either side is unknown. */
export function threadPinUnreadCount(pin: SidebarThreadPin) {
  return pin.known === null || pin.seen === null
    ? 0
    : Math.max(0, pin.known - pin.seen);
}

export function addSidebarThreadPin(
  pins: readonly SidebarThreadPin[],
  input: {
    id: string;
    channelId: string;
    title: string;
    known?: number | null;
  },
): readonly SidebarThreadPin[] {
  if (
    !isPinnableThreadId(input.id) ||
    !input.channelId ||
    pins.some((pin) => pin.id === input.id) ||
    pins.length >= MAX_SIDEBAR_THREAD_PINS
  )
    return pins;
  const known = count(input.known);
  return [
    ...pins,
    {
      id: input.id,
      channelId: input.channelId,
      title: clampTitle(input.title.trim() || FALLBACK_TITLE),
      // Pinning starts with nothing unread: everything so far is the baseline.
      seen: known,
      known,
    },
  ];
}

export function removeSidebarThreadPin(
  pins: readonly SidebarThreadPin[],
  id: string,
): readonly SidebarThreadPin[] {
  return pins.some((pin) => pin.id === id)
    ? pins.filter((pin) => pin.id !== id)
    : pins;
}

export function moveSidebarThreadPin(
  pins: readonly SidebarThreadPin[],
  id: string,
  toIndex: number,
): readonly SidebarThreadPin[] {
  const from = pins.findIndex((pin) => pin.id === id);
  const to = Math.max(0, Math.min(pins.length - 1, toIndex));
  if (from < 0 || from === to) return pins;
  const next = [...pins];
  const [pin] = next.splice(from, 1);
  next.splice(to, 0, pin);
  return next;
}

/** A blank rename restores the default title. */
export function renameSidebarThreadPin(
  pins: readonly SidebarThreadPin[],
  id: string,
  title: string,
): readonly SidebarThreadPin[] {
  const trimmed = clampTitle(title.replace(/\s+/g, " ").trim());
  const index = pins.findIndex((pin) => pin.id === id);
  if (index < 0) return pins;
  const current = pins[index];
  const customTitle =
    trimmed && trimmed !== current.title ? trimmed : undefined;
  if (customTitle === current.customTitle) return pins;
  const next = { ...current };
  if (customTitle) next.customTitle = customTitle;
  else delete next.customTitle;
  return pins.map((pin, at) => (at === index ? next : pin));
}

/**
 * Record a relay summary count. `open` means the user is viewing the thread,
 * which is the only way `seen` advances. A first observation sets the baseline
 * (no unread from before we knew), and a lower count (deletes) never leaves a
 * baseline above the total. Only a `live` relay summary (kind 39005, pushed
 * after every mutation) may lower the count; a cached-window count can be
 * stale or summary-less, so it may only raise it.
 */
export function observeSidebarThreadCount(
  pins: readonly SidebarThreadPin[],
  id: string,
  descendantCount: number,
  open: boolean,
  live = true,
): readonly SidebarThreadPin[] {
  const observed = count(descendantCount);
  const index = pins.findIndex((pin) => pin.id === id);
  if (observed === null || index < 0) return pins;
  const pin = pins[index];
  const known =
    live || pin.known === null ? observed : Math.max(pin.known, observed);
  const seen = open || pin.seen === null ? known : Math.min(pin.seen, known);
  if (pin.known === known && pin.seen === seen) return pins;
  return pins.map((item, at) =>
    at === index ? { ...item, known, seen } : item,
  );
}

/** Viewing the thread catches the pin's own baseline up to what is known. */
export function markSidebarThreadSeen(
  pins: readonly SidebarThreadPin[],
  id: string,
): readonly SidebarThreadPin[] {
  const index = pins.findIndex((pin) => pin.id === id);
  if (index < 0) return pins;
  const pin = pins[index];
  if (pin.known === null || pin.seen === pin.known) return pins;
  return pins.map((item, at) =>
    at === index ? { ...item, seen: item.known } : item,
  );
}

/** Undo an unpin: put the same pin (title, rename, counts) back where it was. */
export function restoreSidebarThreadPin(
  pins: readonly SidebarThreadPin[],
  pin: SidebarThreadPin,
  index: number,
): readonly SidebarThreadPin[] {
  if (
    pins.some((item) => item.id === pin.id) ||
    pins.length >= MAX_SIDEBAR_THREAD_PINS
  )
    return pins;
  const next = [...pins];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, pin);
  return next;
}
