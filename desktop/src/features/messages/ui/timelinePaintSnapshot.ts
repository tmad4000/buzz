import type { QueryClient } from "@tanstack/react-query";

import type { RelayEvent } from "@/shared/api/types";
import { channelMessagesKey } from "../lib/messageQueryKeys";

/**
 * Paint-from-cache for channel re-entry.
 *
 * Re-entering a channel remounts its whole timeline: every row re-runs its
 * render, markdown and layout measurement before virtua lands at the bottom,
 * which is the felt lag even when the messages are cached. When a reader
 * leaves a channel at its live bottom we keep a static copy of what was on
 * screen; re-entering paints that copy in the same commit as the channel
 * switch while the real list mounts underneath, then hands over once the real
 * list has landed (pointer input over the timeline is held until then).
 *
 * The copy is inert, aria-hidden and lives in a CLOSED shadow root, so app
 * code (`document.querySelector`), assistive tech and test locators only ever
 * see the real timeline. The document's stylesheets are adopted into the
 * shadow root and the copy sits inside `display: contents` mirrors of its
 * original ancestors, so ancestor selectors (`.dark *`, theme data attributes)
 * still match and the copy is pixel-identical. Those mirrors are built from
 * the live ancestors at show time, so theme or size changes since the copy
 * was taken apply to it too.
 *
 * Bounded: at most SNAPSHOT_LIMIT channels per query client (LRU), dropped
 * with the client, so identities and communities never share copies.
 */

export const SNAPSHOT_LIMIT = 6;
/** Inert layout containers mirrored under their own tag so tag-qualified
 *  selectors (`html.dark …`, `main …`) match; anything else mirrors as div. */
const MIRROR_TAGS = new Set([
  "html",
  "body",
  "main",
  "section",
  "article",
  "aside",
  "header",
  "footer",
  "nav",
  "div",
  "span",
]);
const AT_BOTTOM_SLACK_PX = 32;
const UNREAD_DIVIDER_SELECTOR = '[data-testid="message-unread-divider"]';

export type TimelinePaintSnapshot = {
  /** Deep, detached copy of the virtualized list host. */
  host: HTMLElement;
  /** Width the copy was laid out at; a different width would mis-wrap. */
  width: number;
  /** Ancestor chain (outermost first) captured with the copy. */
  /** Wrappers between the timeline container and the list host, outermost
   *  first (the container's own ancestors are mirrored live at show time). */
  innerAncestors: MirroredElement[];
  /** The bottom-most visible row and its top's distance above the timeline
   *  container's bottom edge when the reader left; re-entry lands there. */
  anchor: { messageId: string; fromBottom: number } | null;
  /** The cached messages the copy was painted from. */
  source: readonly RelayEvent[] | undefined;
};

type MirroredElement = {
  tagName: string;
  attributes: Array<[string, string]>;
};

/**
 * What ancestor and tag-qualified selectors key on: tag, class, data-*, dir,
 * lang and (for live ancestors) inline style. Inline style matters: theme
 * variables set inline on <html> outrank `.dark { … }` rules, and a mirror
 * carrying only the class would re-declare the class values over them.
 */
function mirrorOf(node: Element, withStyle: boolean): MirroredElement {
  return {
    tagName: MIRROR_TAGS.has(node.localName) ? node.localName : "div",
    attributes: Array.from(node.attributes)
      .filter(
        (attribute) =>
          attribute.name === "class" ||
          attribute.name === "dir" ||
          attribute.name === "lang" ||
          (withStyle && attribute.name === "style") ||
          attribute.name.startsWith("data-"),
      )
      .map((attribute) => [attribute.name, attribute.value]),
  };
}

const stores = new WeakMap<QueryClient, Map<string, TimelinePaintSnapshot>>();

function storeFor(queryClient: QueryClient) {
  let store = stores.get(queryClient);
  if (!store) {
    const created = new Map<string, TimelinePaintSnapshot>();
    // A copy never outlives the cached rows it shows.
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "removed") return;
      const [scope, channelId] = event.query.queryKey;
      if (scope === "channel-messages" && typeof channelId === "string") {
        created.delete(channelId);
      }
    });
    stores.set(queryClient, created);
    store = created;
  }
  return store;
}

function cachedMessages(
  queryClient: QueryClient,
  channelId: string,
): readonly RelayEvent[] | undefined {
  return queryClient.getQueryData<RelayEvent[]>(channelMessagesKey(channelId));
}

/** Same events with the same content, whether or not the array was rebuilt. */
function sameMessages(
  a: readonly RelayEvent[] | undefined,
  b: readonly RelayEvent[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((event, index) => {
    const other = b[index];
    return (
      event === other ||
      (event.id === other.id &&
        event.content === other.content &&
        JSON.stringify(event.tags) === JSON.stringify(other.tags))
    );
  });
}

/**
 * The channel's copy, if the cache still holds exactly what it shows. Any
 * change while the reader was away (an edit, a deletion, a new message
 * merged by the live feed) means the copy would paint something the cache
 * knows is gone; it is dropped and the channel mounts normally.
 */
export function readTimelinePaintSnapshot(
  queryClient: QueryClient,
  channelId: string,
): TimelinePaintSnapshot | null {
  const store = stores.get(queryClient);
  const snapshot = store?.get(channelId) ?? null;
  if (
    snapshot &&
    !sameMessages(snapshot.source, cachedMessages(queryClient, channelId))
  ) {
    store?.delete(channelId);
    return null;
  }
  return snapshot;
}

export function dropTimelinePaintSnapshot(
  queryClient: QueryClient,
  channelId: string,
) {
  stores.get(queryClient)?.delete(channelId);
}

function isAtLiveBottom(scroller: HTMLElement): boolean {
  return (
    scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <=
    AT_BOTTOM_SLACK_PX
  );
}

function quietMedia(root: HTMLElement) {
  for (const media of root.querySelectorAll<HTMLMediaElement>("video, audio")) {
    media.removeAttribute("autoplay");
    media.preload = "none";
  }
  for (const frame of root.querySelectorAll("iframe")) {
    const placeholder = document.createElement("div");
    placeholder.className = frame.className;
    placeholder.style.cssText = frame.style.cssText;
    frame.replaceWith(placeholder);
  }
}

/**
 * Keep only the rows around what the reader saw. The live list mounts several
 * viewports of offscreen rows; re-laying those out in the copy is most of its
 * paint cost. Virtua positions rows absolutely inside a sized content box, so
 * dropping offscreen rows leaves the visible geometry untouched.
 */
function trimToViewport(
  liveScroller: HTMLElement,
  copyScroller: Element | null,
) {
  const liveContent = liveScroller.firstElementChild;
  const copyContent = copyScroller?.firstElementChild;
  if (!(liveContent instanceof HTMLElement) || !copyContent) return;
  const margin = liveScroller.clientHeight / 2;
  const top = liveScroller.scrollTop - margin;
  const bottom = liveScroller.scrollTop + liveScroller.clientHeight + margin;
  const liveRows = Array.from(liveContent.children);
  const copyRows = Array.from(copyContent.children);
  if (liveRows.length !== copyRows.length) return;
  liveRows.forEach((row, index) => {
    if (!(row instanceof HTMLElement)) return;
    const rowTop = row.offsetTop;
    if (rowTop + row.offsetHeight < top || rowTop > bottom) {
      copyRows[index]?.remove();
    }
  });
}

/** The bottom-most visible row and its top's distance above the container's
 *  bottom edge: where re-entry will land it. */
function bottomAnchor(
  scroller: HTMLElement,
  container: HTMLElement,
): TimelinePaintSnapshot["anchor"] {
  const viewport = scroller.getBoundingClientRect();
  const bottom = container.getBoundingClientRect().bottom;
  let anchor: TimelinePaintSnapshot["anchor"] = null;
  for (const row of scroller.querySelectorAll<HTMLElement>(
    "[data-message-id]",
  )) {
    const rect = row.getBoundingClientRect();
    if (rect.height === 0 || rect.top >= viewport.bottom) continue;
    if (rect.bottom <= viewport.top) continue;
    const messageId = row.dataset.messageId;
    if (messageId) anchor = { messageId, fromBottom: bottom - rect.top };
  }
  return anchor;
}

/**
 * Copy the painted list on leave. Only a reader at the live bottom is copied:
 * re-entry lands at the bottom, so the copy and the real list agree and the
 * hand-over is invisible. Never throws (a failed copy just means no copy).
 */
export function captureTimelinePaintSnapshot(
  queryClient: QueryClient,
  channelId: string,
  host: HTMLElement | null,
  container: HTMLElement | null,
) {
  const store = storeFor(queryClient);
  store.delete(channelId);
  try {
    const scroller = host?.firstElementChild;
    if (!host || !(scroller instanceof HTMLElement)) return;
    if (!host.isConnected || host.clientWidth === 0) return;
    if (!scroller.querySelector("[data-message-id]")) return;
    if (!isAtLiveBottom(scroller)) return;
    // The "New" divider stays while the reader remains on the channel but is
    // gone on re-entry; a copy with it would shift at hand-over.
    if (scroller.querySelector(UNREAD_DIVIDER_SELECTOR)) return;
    const copy = host.cloneNode(true) as HTMLElement;
    trimToViewport(scroller, copy.firstElementChild);
    quietMedia(copy);
    if (!container?.contains(host)) return;
    const innerAncestors: MirroredElement[] = [];
    for (
      let node = host.parentElement;
      node && node !== container.parentElement;
      node = node.parentElement
    ) {
      // The container's inline style is the cover's opacity; never copy it.
      innerAncestors.unshift(mirrorOf(node, false));
    }
    store.set(channelId, {
      anchor: bottomAnchor(scroller, container),
      source: cachedMessages(queryClient, channelId),
      innerAncestors,
      host: copy,
      width: host.clientWidth,
    });
    while (store.size > SNAPSHOT_LIMIT) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
  } catch {
    store.delete(channelId);
  }
}

let adoptedSheet: {
  signature: string;
  sheet: CSSStyleSheet | null;
  text: string;
} | null = null;

function documentStyleSignature(): string {
  let signature = String(document.styleSheets.length);
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      signature += `:${sheet.cssRules.length}`;
    } catch {
      signature += ":x";
    }
  }
  return signature;
}

/**
 * Inside the copy's shadow tree `:host` matches the overlay, so `:root,:host`
 * theme blocks would pin stock values there and shadow the app's `:root`
 * overrides (font size, density). Drop `:host` from selector lists so custom
 * properties inherit from the real document root instead.
 */
export function withoutHostSelectors(cssText: string): string {
  return cssText
    .replace(/,\s*:host(?=\s*[,{])/g, "")
    .replace(/(^|[}\n])\s*:host\s*,\s*/g, "$1");
}

/** One combined copy of the document's rules, rebuilt only when they change. */
function documentStyles(): { sheet: CSSStyleSheet | null; text: string } {
  const signature = documentStyleSignature();
  if (adoptedSheet?.signature === signature) return adoptedSheet;
  let text = "";
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules))
        text += `${rule.cssText}\n`;
    } catch {
      // Cross-origin sheet: its rules are not readable; skip it.
    }
  }
  text = withoutHostSelectors(text);
  let sheet: CSSStyleSheet | null = null;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
  } catch {
    sheet = null;
  }
  adoptedSheet = { signature, sheet, text };
  return adoptedSheet;
}

/**
 * Render a snapshot into `overlay` (an empty element exactly covering the
 * real list host) and pin its copied scroller to the bottom. Returns false
 * when the snapshot cannot be shown faithfully (width changed, no shadow DOM).
 */
export function mountTimelinePaintSnapshot(
  overlay: HTMLElement,
  snapshot: TimelinePaintSnapshot,
  container: HTMLElement | null = null,
): boolean {
  if (Math.abs(overlay.clientWidth - snapshot.width) > 1) return false;
  try {
    mountInto(overlay, snapshot, container);
    return true;
  } catch {
    return false;
  }
}

type Alignment = {
  anchor: NonNullable<TimelinePaintSnapshot["anchor"]>;
  container: HTMLElement;
  copy: HTMLElement;
  row: HTMLElement;
  shift: number;
};
const alignments = new WeakMap<HTMLElement, Alignment>();

/** How far the anchor row sits below where the real list will land it. */
function alignmentError({ anchor, container, row }: Alignment): number {
  return (
    anchor.fromBottom -
    (container.getBoundingClientRect().bottom - row.getBoundingClientRect().top)
  );
}

/**
 * Keep the copy's anchor row where the real list lands it. The ancestors'
 * layout can still settle after the copy is shown (composer height, header),
 * so the overlay re-runs this every frame while it covers the list.
 */
export function realignTimelinePaintSnapshot(overlay: HTMLElement) {
  const alignment = alignments.get(overlay);
  if (!alignment?.row.isConnected) return;
  const error = alignmentError(alignment);
  if (Math.abs(error) < 0.5) return;
  alignment.shift -= error;
  alignment.copy.style.transform = `translateY(${alignment.shift}px)`;
}

/** Closed roots by host: a host keeps its shadow root for life, so a second
 *  mount (StrictMode re-runs layout effects) reuses and refills it. */
const shadowRoots = new WeakMap<HTMLElement, ShadowRoot>();

function shadowRootFor(overlay: HTMLElement): ShadowRoot {
  let root = shadowRoots.get(overlay);
  if (!root) {
    root = overlay.attachShadow({ mode: "closed" });
    shadowRoots.set(overlay, root);
    // e2e only: an expando (never a DOM query surface) for geometry checks.
    if ("__BUZZ_E2E_QUERY_CLIENT__" in window) {
      (
        overlay as { __buzzE2EPaintSnapshotRoot?: ShadowRoot }
      ).__buzzE2EPaintSnapshotRoot = root;
    }
  }
  root.replaceChildren();
  alignments.delete(overlay);
  return root;
}

function mountInto(
  overlay: HTMLElement,
  snapshot: TimelinePaintSnapshot,
  container: HTMLElement | null,
) {
  if (typeof overlay.attachShadow !== "function") {
    throw new Error("no shadow DOM");
  }
  const root = shadowRootFor(overlay);
  const styles = documentStyles();
  if (styles.sheet && "adoptedStyleSheets" in root) {
    root.adoptedStyleSheets = [styles.sheet];
  } else {
    const style = document.createElement("style");
    style.textContent = styles.text;
    root.append(style);
  }
  const outer: MirroredElement[] = [];
  for (let node = overlay.parentElement; node; node = node.parentElement) {
    outer.unshift(mirrorOf(node, true));
  }
  let parent: ParentNode = root;
  for (const ancestor of [...outer, ...snapshot.innerAncestors]) {
    const mirror = document.createElement(ancestor.tagName);
    for (const [name, value] of ancestor.attributes) {
      mirror.setAttribute(name, value);
    }
    mirror.style.setProperty("display", "contents", "important");
    parent.append(mirror);
    parent = mirror;
  }
  // A shadow-tree copy is a separate node each time it is shown.
  const copy = snapshot.host.cloneNode(true) as HTMLElement;
  copy.style.height = "100%";
  parent.append(copy);
  const scroller = copy.firstElementChild;
  if (scroller instanceof HTMLElement) {
    // Re-entry lands at the live bottom; so does the copy.
    scroller.scrollTop = scroller.scrollHeight;
    if (snapshot.anchor && container) {
      const row = scroller.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(snapshot.anchor.messageId)}"]`,
      );
      if (row) {
        const alignment = {
          anchor: snapshot.anchor,
          container,
          copy,
          row,
          shift: 0,
        };
        alignments.set(overlay, alignment);
        // The overlay's box need not match the real scroller's viewport;
        // scroll what the copy can, shift the rest.
        scroller.scrollTop += alignmentError(alignment);
        realignTimelinePaintSnapshot(overlay);
      }
    }
  }
  // `url(#id)` references (avatar clip paths) resolve in the copy's own tree.
  const svgs = new Set<Element>();
  for (const clip of document.querySelectorAll("svg clipPath[id]")) {
    const svg = clip.closest("svg");
    if (svg) svgs.add(svg);
  }
  for (const svg of svgs) root.append(svg.cloneNode(true));
}
