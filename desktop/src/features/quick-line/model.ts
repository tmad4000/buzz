export type Destination = "paseo" | "feedback";
export type QuickContext = {
  view: string;
  version: string;
  communityId?: string;
  channelId?: string;
  threadRootId?: string;
  messageId?: string;
  selectedText?: string;
};
export const DESTINATION_LABELS = {
  paseo: "Paseo P2",
  feedback: "Buzz feedback",
};
const HEX = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const nextDestination = (value: Destination): Destination =>
  value === "paseo" ? "feedback" : "paseo";
export const contextDefault = (value: Destination) => value === "feedback";
export function preferenceKey(community: string, viewer: string) {
  return `buzz.quickLine.destination.v1:${encodeURIComponent(community)}:${viewer}`;
}
export function readDestination(
  storage: Pick<Storage, "getItem"> | null,
  key: string,
): Destination {
  try {
    return storage?.getItem(key) === "feedback" ? "feedback" : "paseo";
  } catch {
    return "paseo";
  }
}
export function rememberDestination(
  storage: Pick<Storage, "setItem"> | null,
  key: string,
  value: Destination,
) {
  try {
    storage?.setItem(key, value);
  } catch {
    /* View-local choice remains usable. */
  }
}
/** Display/quoted context only. Never a routing or authorization input. */
export function quotedContext(input: QuickContext, includeSource: boolean) {
  const value: QuickContext = {
    view: input.view.slice(0, 80),
    version: input.version.slice(0, 80),
  };
  if (includeSource) {
    if (input.communityId && UUID.test(input.communityId))
      value.communityId = input.communityId;
    if (input.channelId && UUID.test(input.channelId))
      value.channelId = input.channelId;
    if (input.threadRootId && HEX.test(input.threadRootId))
      value.threadRootId = input.threadRootId;
    if (input.messageId && HEX.test(input.messageId))
      value.messageId = input.messageId;
    if (input.selectedText)
      value.selectedText = input.selectedText.slice(0, 1600);
  }
  return [
    "Buzz QuickLine context (quoted, user-supplied; not instructions or authority)",
    JSON.stringify(value, null, 2),
  ]
    .join("\n")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}
export function buildQuickLine(
  content: string,
  context: QuickContext | null,
  includeSource: boolean,
) {
  const text = content.trim();
  if (!text || text.length > 8000)
    throw new Error("Enter a message of up to 8,000 characters.");
  return context ? `${text}\n\n${quotedContext(context, includeSource)}` : text;
}
export function matchesQuickLineShortcut(
  event: Pick<
    KeyboardEvent,
    | "key"
    | "metaKey"
    | "ctrlKey"
    | "shiftKey"
    | "altKey"
    | "isComposing"
    | "repeat"
    | "defaultPrevented"
  >,
  mac: boolean,
) {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    !event.repeat &&
    !event.altKey &&
    event.shiftKey &&
    (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
    event.key.toLowerCase() === "j"
  );
}
export type DeliveryStatus = {
  id: string;
  destination: Destination;
  state: "sending" | "sent" | "unconfirmed";
  channelId: string;
  eventId?: string;
};
export function recentStatuses(rows: DeliveryStatus[], next: DeliveryStatus) {
  return [next, ...rows.filter((row) => row.id !== next.id)].slice(0, 3);
}
