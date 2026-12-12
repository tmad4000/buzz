/**
 * The desktop message catalogue: the only place user-facing error/warning
 * English lives for the surfaces that use `toUserMessage`.
 *
 * Every message is title (what happened) · reason (why) · next (one action).
 * Raw relay/HTTP/runtime text is never copy: it goes to `details`, which the
 * UI shows only behind a collapsible, copyable "Details" control.
 *
 * Placeholders use ICU-style `{name}` slots, never sentence concatenation, so
 * a later move to an i18n library is mechanical. A template whose slot is not
 * supplied falls back to its `fallback` copy.
 */

export type MessageSeverity = "info" | "warning" | "error" | "blocked";

/** Actions the app itself can perform; anything else is text guidance. */
export type MessageAction = "retry" | "reconnect" | "open_agent_settings";

export type CopyTemplate = { text: string; fallback?: string };

/** What happened, per surface. Area titles name the object, past tense. */
export type MessageArea =
  | "send"
  | "edit"
  | "upload"
  | "mention"
  | "pin"
  | "unpin"
  | "moderation"
  | "moderation_action"
  | "relay"
  | "updater_check"
  | "updater_install"
  | "agent_start"
  | "generic";

export const AREA_TITLES: Record<MessageArea, CopyTemplate> = {
  send: { text: "Message not sent" },
  edit: { text: "Edit not saved" },
  upload: { text: "{file} wasn't attached", fallback: "Attachment not added" },
  mention: {
    text: "Couldn't add {agent} to this message",
    fallback: "Agent mention not ready",
  },
  pin: { text: "Message not pinned" },
  unpin: { text: "Pin not removed" },
  moderation: { text: "Reports didn't load" },
  moderation_action: { text: "Moderation action not applied" },
  relay: {
    text: "Channels from {community} didn't load",
    fallback: "Channels didn't load",
  },
  updater_check: { text: "Couldn't check for updates" },
  updater_install: { text: "Update not installed" },
  agent_start: { text: "{agent} didn't start", fallback: "Agent didn't start" },
  generic: { text: "Action didn't finish" },
};

export type CauseEntry = {
  severity: MessageSeverity;
  reason: CopyTemplate;
  next: CopyTemplate;
  action?: MessageAction;
};

/**
 * Why it happened and what to do, keyed by a stable code. Codes are shared
 * with mobile (REPORT-MESSAGE-STANDARD §2.4) and used by tests and telemetry.
 */
export const CAUSES = {
  "relay.blocked.not_member": {
    severity: "blocked",
    reason: {
      text: "Only members of #{channel} can post here.",
      fallback: "Only channel members can post here.",
    },
    next: { text: "Ask a channel admin to add you." },
  },
  "relay.blocked": {
    severity: "blocked",
    reason: { text: "The community blocked this action." },
    next: { text: "Ask a community admin." },
  },
  "relay.access_revoked": {
    severity: "blocked",
    reason: {
      text: "You no longer have access to #{channel}.",
      fallback: "You no longer have access to this channel.",
    },
    next: { text: "Ask a community admin to restore access." },
  },
  "relay.restricted": {
    severity: "blocked",
    reason: { text: "Your role doesn't allow this here." },
    next: { text: "Ask a community admin." },
  },
  "relay.auth": {
    severity: "error",
    reason: { text: "The community didn't accept this device's identity." },
    next: { text: "Reconnect, then try again." },
    action: "reconnect",
  },
  "relay.rate_limited": {
    severity: "warning",
    reason: { text: "The community limits how often you can post." },
    next: {
      text: "Buzz will retry in {seconds}s.",
      fallback: "Wait a moment, then try again.",
    },
  },
  "relay.invalid": {
    severity: "error",
    reason: { text: "The community couldn't accept what Buzz sent." },
    next: { text: "Update Buzz, or copy details and send feedback." },
  },
  "relay.unsupported": {
    severity: "error",
    reason: { text: "This community doesn't support this action." },
    next: { text: "Copy details and send feedback." },
  },
  "relay.offline": {
    severity: "warning",
    reason: { text: "Buzz can't reach the community." },
    next: {
      text: "Check your network or VPN. Buzz retries when you reconnect.",
    },
    action: "retry",
  },
  timeout: {
    severity: "error",
    reason: { text: "It took too long to get an answer." },
    next: { text: "Try again." },
    action: "retry",
  },
  "send.timeout": {
    severity: "error",
    reason: { text: "The community didn't answer in time." },
    next: { text: "Retry. Buzz checks it isn't sent twice." },
    action: "retry",
  },
  "http.unauthorized": {
    severity: "error",
    reason: { text: "Buzz couldn't sign in to the community." },
    next: { text: "Reconnect, then try again." },
    action: "reconnect",
  },
  "http.forbidden": {
    severity: "blocked",
    reason: { text: "Your account doesn't have permission for this." },
    next: { text: "Ask a community admin." },
  },
  "http.not_found": {
    severity: "error",
    reason: { text: "The community couldn't find what Buzz asked for." },
    next: { text: "Refresh, then try again." },
  },
  "http.too_large": {
    severity: "error",
    reason: { text: "It's larger than the community allows." },
    next: { text: "Choose a smaller file." },
  },
  "http.server": {
    severity: "error",
    reason: { text: "The community's server had a problem." },
    next: { text: "Try again in a minute." },
    action: "retry",
  },
  "send.community_changed": {
    severity: "warning",
    reason: { text: "You switched communities before it was sent." },
    next: { text: "Buzz sends it when you switch back." },
  },
  "send.account_unavailable": {
    severity: "warning",
    reason: { text: "This community's account isn't available yet." },
    next: { text: "Buzz sends it once the account is ready." },
  },
  "send.agent_left_dm": {
    severity: "blocked",
    reason: { text: "A mentioned agent is no longer in this DM." },
    next: { text: "Edit the queued message to remove the mention." },
  },
  "send.unconfirmed_edit": {
    severity: "warning",
    reason: { text: "Buzz hasn't confirmed this message was delivered." },
    next: { text: "Retry first, then edit." },
  },
  "send.in_flight": {
    severity: "info",
    reason: { text: "This message is sending right now." },
    next: { text: "Wait for it to finish, then try again." },
  },
  "send.gone": {
    severity: "info",
    reason: { text: "This message was already sent or deleted." },
    next: { text: "Nothing else to do." },
  },
  "send.edit_superseded": {
    severity: "warning",
    reason: { text: "A newer edit replaced this one." },
    next: { text: "Open the message again to edit it." },
  },
  "send.storage_busy": {
    severity: "warning",
    reason: { text: "Another Buzz window is using the outbox." },
    next: { text: "Try again in a moment." },
  },
  "mention.ambiguous": {
    severity: "blocked",
    reason: {
      text: "@{name} matches more than one person.",
      fallback: "A mention matches more than one person.",
    },
    next: { text: "Choose the recipient from the mention picker." },
  },
  "send.thread_moved": {
    severity: "error",
    reason: { text: "The thread it replies to changed." },
    next: { text: "Edit the reply, then send it again." },
  },
  "agent.denied": {
    severity: "blocked",
    reason: { text: "The community denied this agent access." },
    next: { text: "Check the agent's community membership." },
    action: "open_agent_settings",
  },
  "agent.model_missing": {
    severity: "error",
    reason: { text: "The agent's configured model isn't available." },
    next: { text: "Choose another model in agent settings." },
    action: "open_agent_settings",
  },
  "agent.no_runtime": {
    severity: "error",
    reason: { text: "No agent runtime is available on this computer." },
    next: { text: "Install or start an agent runtime, then try again." },
  },
  "agent.unauthorized": {
    severity: "blocked",
    reason: { text: "Buzz couldn't authorize a mentioned agent." },
    next: {
      text: "Check its access and channel membership, or remove the mention.",
    },
  },
  "agent.not_in_thread": {
    severity: "blocked",
    reason: { text: "Agents can't be mentioned in this conversation." },
    next: { text: "Mention the agent in a channel instead." },
  },
  "update.offline": {
    severity: "warning",
    reason: { text: "Buzz couldn't reach the update server." },
    next: { text: "Check your network. Buzz will try again later." },
    action: "retry",
  },
  "update.server_refused": {
    severity: "warning",
    reason: { text: "The update server refused the request." },
    next: { text: "Buzz will try again later." },
  },
  unknown: {
    severity: "error",
    reason: { text: "Buzz couldn't finish this." },
    next: {
      text: "Try again. If it keeps happening, copy details and send feedback.",
    },
    action: "retry",
  },
} as const satisfies Record<string, CauseEntry>;

export type CauseCode = keyof typeof CAUSES;

const SLOT = /\{(\w+)\}/g;

/** Fill `{slot}`s; any missing slot selects the template's fallback copy. */
export function renderCopy(
  template: CopyTemplate,
  vars: Readonly<Record<string, string | number | undefined>> = {},
): string {
  let missing = false;
  const text = template.text.replace(SLOT, (_, name: string) => {
    const value = vars[name];
    if (value === undefined || value === "") {
      missing = true;
      return "";
    }
    return String(value);
  });
  if (!missing) return text;
  return template.fallback ?? text.replace(/\s+/g, " ").trim();
}
