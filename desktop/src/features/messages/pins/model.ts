import type { RelayEvent } from "@/shared/api/types";
export const PIN_KIND = 40004;
export function targetId(event: RelayEvent): string | undefined {
  return event.tags.find((tag) => tag[0] === "e")?.[1];
}
// A signer can only remove their own pin. Stable event ordering also resolves
// concurrent operations with equal timestamps independently of arrival order.
export function activePins(
  events: RelayEvent[],
  channel: string,
): RelayEvent[] {
  const latest = new Map<string, RelayEvent>();
  for (const event of [...events].sort(
    (a, b) => a.created_at - b.created_at || b.id.localeCompare(a.id),
  )) {
    if (
      event.kind !== PIN_KIND ||
      !event.tags.some((t) => t[0] === "h" && t[1] === channel)
    )
      continue;
    const target = targetId(event);
    if (
      !target ||
      !/^[a-f0-9]{64}$/.test(target) ||
      !["pin", "unpin"].includes(event.content)
    )
      continue;
    latest.set(`${event.pubkey}:${target}`, event);
  }
  return [...latest.values()].filter((e) => e.content === "pin");
}

export type PinGroup = {
  target: string;
  /** Signers with an active pin, most recent first. */
  signers: string[];
  pinnedAt: number;
};
/** One entry per pinned message, newest pin first. */
export function pinGroups(events: RelayEvent[], channel: string): PinGroup[] {
  const groups = new Map<string, PinGroup>();
  for (const pin of activePins(events, channel).sort(
    (a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id),
  )) {
    const target = targetId(pin);
    if (!target) continue;
    const group = groups.get(target);
    if (group) group.signers.push(pin.pubkey);
    else
      groups.set(target, {
        target,
        signers: [pin.pubkey],
        pinnedAt: pin.created_at,
      });
  }
  return [...groups.values()];
}
/** Kind 40004 also carries channel Page data, which is never a pin. */
export function isPinOperation(event: RelayEvent): boolean {
  return event.content === "pin" || event.content === "unpin";
}
export function pinPreview(content: string): string {
  return (
    content
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\s+/g, " ")
      .trim() || "Attachment"
  );
}
