import {
  AREA_TITLES,
  CAUSES,
  type CauseCode,
  type MessageAction,
  type MessageArea,
  type MessageSeverity,
  renderCopy,
} from "./catalogue";

/** One user-facing message: what · why · next, with raw text only in details. */
export type UserMessage = {
  code: CauseCode;
  area: MessageArea;
  severity: MessageSeverity;
  title: string;
  reason: string;
  next: string;
  action?: MessageAction;
  /** Raw relay/HTTP/runtime text. Never inline: Details + Copy only. */
  details?: string;
};

export type UserMessageContext = {
  area: MessageArea;
  /** Copy placeholders: channel, community, file, agent, … */
  vars?: Readonly<Record<string, string | number | undefined>>;
  /** Structured agent JSON-RPC code when the caller has it. */
  agentErrorCode?: number | null;
};

/** An HTTP failure whose status and request detail stay out of the copy. */
export class HttpStatusError extends Error {
  readonly status: number;
  readonly detail: string;
  constructor(status: number, detail: string, message?: string) {
    super(message ?? `Request failed with HTTP ${status}.`);
    this.name = "HttpStatusError";
    this.status = status;
    this.detail = detail;
  }
}

/** The raw text of anything thrown, for classification and Details only. */
export function rawErrorText(error: unknown): string {
  if (error instanceof HttpStatusError)
    return `HTTP ${error.status} · ${error.detail}`;
  if (error instanceof Error) return error.message.trim();
  if (typeof error === "string") return error.trim();
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  )
    return error.message.trim();
  return "";
}

/**
 * NIP-01 machine-readable prefixes, only where the relay puts them: at the
 * start of a line, optionally after an `Error:` wrapper, the HTTP transport's
 * `relay rejected event:` / `relay returned NNN …:` or a `<name>: ` label.
 * A prefix word in the middle of local prose is not a relay answer.
 */
const RELAY_PREFIX =
  /^(?:Error:\s*)?(?:[^:\n]{1,40}:\s+)?(?:relay rejected event:\s*|relay returned \d{3}[^:\n]*:\s*|relay\s+)?(blocked|restricted|auth-required|rate-limited|invalid|pow|unsupported):\s*/im;
const HTTP_STATUS =
  /(?:relay returned|status|HTTP)\s*(\d{3})\b|\((\d{3})\)|\b(\d{3}) (?:Bad Request|Unauthorized|Forbidden|Not Found|Payload Too Large|Content Too Large|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/i;
const AGENT_CODE = /Agent reported error \(code (-?\d+)\)/;

type Classified = {
  code: CauseCode;
  vars?: Record<string, string | number>;
};

function classifyStatus(status: number): CauseCode | null {
  if (status === 401) return "http.unauthorized";
  if (status === 403) return "http.forbidden";
  if (status === 404) return "http.not_found";
  if (status === 408) return "timeout";
  if (status === 413) return "http.too_large";
  if (status === 429) return "relay.rate_limited";
  if (status === 400 || status === 409 || status === 422)
    return "relay.invalid";
  if (status >= 500 && status <= 599) return "http.server";
  return null;
}

function classifyAgentCode(code: number): CauseCode | null {
  if (code === -32001) return "agent.denied";
  if (code === -32002) return "agent.model_missing";
  return null;
}

/**
 * Classify raw error text into a catalogue code. Exported for tests and for
 * callers that only need the code (telemetry, retry policy stays elsewhere).
 */
export function classifyError(
  error: unknown,
  agentErrorCode?: number | null,
): Classified {
  const raw = rawErrorText(error);
  if (agentErrorCode != null) {
    const code = classifyAgentCode(agentErrorCode);
    if (code) return { code };
  }
  const embeddedAgent = AGENT_CODE.exec(raw);
  if (embeddedAgent) {
    const code = classifyAgentCode(Number(embeddedAgent[1]));
    if (code) return { code };
  }
  if (/^(?:Error:\s*)?relay unreachable:/im.test(raw))
    return { code: "relay.offline" };
  const prefix = RELAY_PREFIX.exec(raw);
  if (prefix) {
    const rest = raw.slice(prefix.index + prefix[0].length);
    switch (prefix[1].toLowerCase()) {
      case "blocked":
        return {
          code: /not (?:a )?member|members? only|membership/i.test(rest)
            ? "relay.blocked.not_member"
            : "relay.blocked",
        };
      case "restricted":
        return {
          code: /access revoked/i.test(rest)
            ? "relay.access_revoked"
            : "relay.restricted",
        };
      case "auth-required":
        return { code: "relay.auth" };
      case "rate-limited": {
        const hint = /retry in (\d+)s/i.exec(rest);
        return {
          code: "relay.rate_limited",
          vars: hint ? { seconds: Number(hint[1]) } : undefined,
        };
      }
      case "invalid":
        return {
          code: /root tag does not match thread ancestry/i.test(rest)
            ? "send.thread_moved"
            : "relay.invalid",
        };
      default:
        return { code: "relay.unsupported" };
    }
  }
  if (/relay authentication rejected/i.test(raw)) return { code: "relay.auth" };
  const status =
    error instanceof HttpStatusError
      ? error.status
      : Number(HTTP_STATUS.exec(raw)?.slice(1).find(Boolean) ?? Number.NaN);
  if (Number.isFinite(status)) {
    const code = classifyStatus(status);
    if (code) return { code };
  }
  if (
    /failed to fetch|network ?error|not connected|connection (?:refused|reset|closed)|ECONNREFUSED|ENOTFOUND|device is offline/i.test(
      raw,
    )
  )
    return { code: "relay.offline" };
  // App-owned outbox and composer errors keep their specific guidance.
  const appOwned = classifyAppOwned(raw);
  if (appOwned) return appOwned;
  if (/timed out|timeout|deadline exceeded/i.test(raw))
    return { code: "timeout" };
  if (/community changed/i.test(raw)) return { code: "send.community_changed" };
  if (/community's account to be available/i.test(raw))
    return { code: "send.account_unavailable" };
  if (/could not authorize a mentioned agent/i.test(raw))
    return { code: "agent.unauthorized" };
  if (/no (?:agent |available )+runtime/i.test(raw))
    return { code: "agent.no_runtime" };
  if (/agent mentions? (?:are|is) not (?:available|supported)/i.test(raw))
    return { code: "agent.not_in_thread" };
  return { code: "unknown" };
}

function classifyAppOwned(raw: string): Classified | null {
  if (/no longer a participant in this DM/i.test(raw))
    return { code: "send.agent_left_dm" };
  if (/retry to confirm delivery before editing/i.test(raw))
    return { code: "send.unconfirmed_edit" };
  if (/currently sending/i.test(raw)) return { code: "send.in_flight" };
  if (/already sent or deleted/i.test(raw)) return { code: "send.gone" };
  if (/no longer owns the message/i.test(raw))
    return { code: "send.edit_superseded" };
  if (/outbox storage is busy in another window/i.test(raw))
    return { code: "send.storage_busy" };
  const ambiguous = /The mention @(.{1,40}?) is ambiguous/.exec(raw);
  if (ambiguous)
    return { code: "mention.ambiguous", vars: { name: ambiguous[1] } };
  return null;
}

/**
 * Some surfaces talk to a server other than the community relay. Their
 * transport causes get surface-specific copy instead of community wording.
 */
function forArea(code: CauseCode, area: MessageArea): CauseCode {
  // Only a publication can be a duplicate; local waits get neutral copy.
  if (code === "timeout" && (area === "send" || area === "edit"))
    return "send.timeout";
  if (area !== "updater_check" && area !== "updater_install") return code;
  if (code === "relay.offline" || code === "timeout") return "update.offline";
  if (code.startsWith("http.") || code.startsWith("relay."))
    return "update.server_refused";
  return code;
}

/**
 * The one desktop error mapper: anything thrown → a catalogue message.
 * Raw text never reaches title/reason/next; it is kept in `details`.
 */
export function toUserMessage(
  error: unknown,
  context: UserMessageContext,
): UserMessage {
  const classified = classifyError(error, context.agentErrorCode);
  const code = forArea(classified.code, context.area);
  const derived = classified.vars;
  const vars = { ...context.vars, ...derived };
  const cause = CAUSES[code];
  const raw = rawErrorText(error);
  return {
    code,
    area: context.area,
    severity: cause.severity,
    title: renderCopy(AREA_TITLES[context.area], vars),
    reason: renderCopy(cause.reason, vars),
    next: renderCopy(cause.next, vars),
    action: "action" in cause ? cause.action : undefined,
    details: raw || undefined,
  };
}

/** Plain-text form for surfaces that only take a string (title. reason next). */
export function userMessageText(message: UserMessage): string {
  return `${message.title}. ${message.reason} ${message.next}`;
}
