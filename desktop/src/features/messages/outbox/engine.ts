import { DEFAULT_DEADLINES, withDeadline, withStallDeadline } from "./deadline";
import { OutboxConflictError } from "./errors";
import type { RelayEvent } from "@/shared/api/types";
import type { ImetaMedia } from "../lib/imetaMediaMarkdown";
import type { OutboxLookup, OutboxRecord, OutboxStorage } from "./types";

export type OutboxTransport = {
  owns: (row: OutboxRecord) => Promise<boolean>;
  upload: (
    row: OutboxRecord,
    index: number,
    progress: (value: number) => void,
  ) => Promise<ImetaMedia>;
  prepare: (row: OutboxRecord) => Promise<RelayEvent>;
  find: (row: OutboxRecord) => Promise<OutboxLookup>;
  publish: (row: OutboxRecord) => Promise<void>;
  accepted: (row: OutboxRecord) => void;
  authorize: (row: OutboxRecord) => Promise<void>;
  prepareAgents: (row: OutboxRecord) => Promise<void>;
  wake: (
    row: OutboxRecord,
    pubkey: string,
    replayFloorUnix: number,
  ) => Promise<void>;
};

export function conversationKey(row: OutboxRecord): string {
  const m = row.message;
  return JSON.stringify([
    m.relayUrl,
    m.signerPubkey,
    m.channelId,
    m.rootEventId,
  ]);
}

/** Retry times persist across restarts; jitter prevents a reconnect stampede. */
export function retryDelay(attempts: number, random = Math.random): number {
  return (
    Math.min(300_000, 1_000 * 2 ** Math.min(attempts - 1, 9)) *
    (0.8 + random() * 0.4)
  );
}

/**
 * Relay-side conditions also answered with 400. A timestamp refusal recovers by
 * re-signing once the signature expires; the others clear on their own.
 */
const TRANSIENT_REFUSAL =
  /timestamp too far|db error|database error|writes are fenced/i;
const ROOT_MISMATCH = /root tag does not match thread ancestry/i;

/**
 * A definitive answer that this event will never be stored as signed.
 * `POST /events` reports these as a bare 4xx ("relay returned 400 Bad Request:
 * invalid: …"), so status must be classified too: treating them as transient
 * retries a doomed event forever behind an optimistic "Sending…". 401, 408,
 * 425 and 429 stay retryable.
 */
export function isRelayRejection(error: string, publishing: boolean): boolean {
  if (TRANSIENT_REFUSAL.test(error)) return false;
  return (
    /relay rejected event:|forbidden|not authorized|invalid channel|invalid .*tag/i.test(
      error,
    ) ||
    (publishing &&
      /^relay returned (400|403|409|410|413|415|422)\b/i.test(error))
  );
}

const MAX_LANES = 12;
/** Attachment lanes hold raw files in memory. */
const MAX_MEDIA_LANES = 3;

/** Process the head of each conversation. The caller holds the cross-window lock. */
export class OutboxEngine {
  private storage: OutboxStorage;
  private transport: OutboxTransport;
  private changed: () => Promise<void>;
  private progress: (id: string, value: number) => void;
  private now: () => number;
  private deadlines: typeof DEFAULT_DEADLINES;
  private requestScan: (() => void) | undefined;

  constructor(
    storage: OutboxStorage,
    transport: OutboxTransport,
    changed: () => Promise<void>,
    progress: (id: string, value: number) => void,
    now = Date.now,
    deadlines: typeof DEFAULT_DEADLINES = DEFAULT_DEADLINES,
  ) {
    this.storage = storage;
    this.transport = transport;
    this.changed = changed;
    this.progress = progress;
    this.now = now;
    this.deadlines = deadlines;
  }

  /** Let a running drain pick up new or newly due rows; otherwise a no-op. */
  rescan(): void {
    this.requestScan?.();
  }

  /**
   * Resolves once every started lane settles, so the caller keeps the worker
   * lock. Rows arriving meanwhile start through `rescan`: an unsettled lane
   * never delays another conversation.
   */
  async drain(): Promise<void> {
    const active = new Map<string, boolean>();
    const attempted = new Set<string>();
    const failures: unknown[] = [];
    let scans = 0;
    let finish: () => void = () => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const scan = async () => {
      scans++;
      try {
        const lanes = new Map<string, OutboxRecord[]>();
        for (const row of await this.all()) {
          const key = conversationKey(row);
          lanes.set(key, [...(lanes.get(key) ?? []), row]);
        }
        for (const [key, lane] of lanes) {
          if (active.has(key) || attempted.has(key)) continue;
          const due = lane.some(
            (row) =>
              (row.state === "waiting" || row.state === "sending") &&
              row.nextAttemptAt <= this.now(),
          );
          if (!due) continue;
          if (active.size >= MAX_LANES) break;
          const media = lane.some((row) => row.attachments.length > 0);
          if (
            media &&
            [...active.values()].filter(Boolean).length >= MAX_MEDIA_LANES
          )
            continue;
          active.set(key, media);
          attempted.add(key);
          void this.drainLane(lane)
            .catch((error: unknown) => failures.push(error))
            .then(() => {
              active.delete(key);
              // Capacity freed: start lanes this pass has not attempted.
              return scan();
            });
        }
      } catch (error) {
        failures.push(error);
      } finally {
        scans--;
        if (scans === 0 && active.size === 0) {
          this.requestScan = undefined;
          finish();
        }
      }
    };
    this.requestScan = () => {
      attempted.clear();
      void scan();
    };
    void scan();
    await finished;
    if (failures.length > 0) throw failures[0];
  }

  private async drainLane(lane: OutboxRecord[]): Promise<void> {
    for (const captured of lane) {
      const row = (await this.all()).find(
        (current) => current.id === captured.id,
      );
      if (!row) continue;
      // A refused message was never delivered and nothing can depend on it: a
      // queued row can only reply to an event the relay already has.
      if (row.state === "failed") continue;
      if (row.state === "editing" || row.nextAttemptAt > this.now()) {
        if (row.accepted) continue;
        break;
      }
      if (!(await this.ownsOrExplain(row))) break;
      if (await this.send(row)) continue;
      const settled = row.accepted || (row.state as string) === "failed";
      if (!settled) break;
    }
  }

  private all(): Promise<OutboxRecord[]> {
    return withDeadline(
      this.storage.all(),
      this.deadlines.storage,
      "Reading the outbox",
    );
  }

  private find(row: OutboxRecord): Promise<OutboxLookup> {
    return withDeadline(
      this.transport.find(row),
      this.deadlines.find,
      "Confirming earlier delivery",
    );
  }

  private owns(row: OutboxRecord): Promise<boolean> {
    return withDeadline(
      this.transport.owns(row),
      this.deadlines.owns,
      "Checking the active account",
    );
  }

  /** A row this session cannot send must say so instead of waiting silently. */
  private async ownsOrExplain(row: OutboxRecord): Promise<boolean> {
    let reason = "Waiting for this community's account to be available.";
    try {
      if (await this.owns(row)) return true;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    if (row.error !== reason || row.state === "sending") {
      row.error = reason;
      // Nothing is in flight: leave Retry, Edit and Delete available.
      row.state = "waiting";
      try {
        await this.checkpoint(row);
      } catch (error) {
        if (!(error instanceof OutboxConflictError)) throw error;
      }
    }
    return false;
  }

  private async checkpoint(row: OutboxRecord): Promise<void> {
    await withDeadline(
      this.storage.put(row),
      this.deadlines.storage,
      "Saving the outbox",
    );
    row.revision++;
    await withDeadline(
      this.changed(),
      this.deadlines.storage,
      "Reading the outbox",
    );
  }

  private async send(row: OutboxRecord): Promise<boolean> {
    let removed = false;
    let publishing = false;
    let wasUncertain = false;
    try {
      row.state = "sending";
      await this.checkpoint(row);
      if (!row.accepted) {
        // A successful authenticated lookup must precede every publication,
        // especially replacement of an expired signature after a long outage.
        const existing = await this.find(row);
        if (existing) {
          if ("event" in existing) row.signedEvent = existing.event;
          else {
            row.deleted = true;
            row.wakes = [];
          }
          row.accepted = true;
          await this.checkpoint(row);
          this.transport.accepted(row);
        }
      }
      if (!row.accepted) {
        const expired =
          row.signedEvent &&
          Math.floor(this.now() / 1000) - row.signedEvent.created_at > 900;
        if (!row.signedEvent || expired) {
          for (let index = 0; index < row.attachments.length; index++) {
            if (row.attachments[index].descriptor) continue;
            if (!(await this.owns(row)))
              throw new Error("Community changed; waiting to reconnect.");
            row.attachments[index].descriptor = await withStallDeadline(
              (alive) =>
                this.transport.upload(row, index, (value) => {
                  if (!alive()) return;
                  this.progress(
                    row.id,
                    (index + value) / row.attachments.length,
                  );
                }),
              this.deadlines.uploadStall,
              "Uploading the attachment",
            );
            await this.checkpoint(row);
          }
          if (!(await this.owns(row)))
            throw new Error("Community changed; waiting to reconnect.");
          if (!row.agentsPrepared) {
            await withDeadline(
              this.transport.prepareAgents(row),
              this.deadlines.agents,
              "Preparing agents",
            );
            row.agentsPrepared = true;
            await this.checkpoint(row);
          }
          const previousId = row.signedEvent?.id;
          row.signedEvent = await withDeadline(
            this.transport.prepare(row),
            this.deadlines.prepare,
            "Preparing the message",
          );
          row.signedEventIds = [
            ...new Set([
              ...(row.signedEventIds ?? []),
              ...(previousId ? [previousId] : []),
              row.signedEvent.id,
            ]),
          ];
          // A crash before this commit cannot have published anything. A crash
          // after it will always retry the exact same signed event.
          await this.checkpoint(row);
        }
        if (!(await this.owns(row)))
          throw new Error("Community changed; waiting to reconnect.");
        await withDeadline(
          this.transport.authorize(row),
          this.deadlines.authorize,
          "Checking recipients",
        );
        if (!(await this.owns(row)))
          throw new Error("Community changed; waiting to reconnect.");
        wasUncertain = row.deliveryUncertain === true;
        row.deliveryUncertain = true;
        await this.checkpoint(row);
        publishing = true;
        await withDeadline(
          this.transport.publish(row),
          this.deadlines.publish,
          "Publishing",
        );
        publishing = false;
        row.accepted = true;
        row.error = undefined;
        await this.checkpoint(row);
        try {
          this.transport.accepted(row);
        } catch {
          /* Projection will reconcile from relay history. */
        }
      }
      for (const wake of [...(row.wakes ?? [])]) {
        if (!(await this.owns(row)))
          throw new Error("Community changed; agent start is queued.");
        await withDeadline(
          this.transport.wake(row, wake.pubkey, wake.replayFloorUnix),
          this.deadlines.agents,
          "Starting the agent",
        );
        row.wakes = row.wakes?.filter(
          (pending) => pending.pubkey !== wake.pubkey,
        );
        await this.checkpoint(row);
      }
      // Acceptance and each agent wake are durably checkpointed separately.
      await withDeadline(
        this.storage.remove(row.id, row.revision),
        this.deadlines.storage,
        "Saving the outbox",
      );
      removed = true;
      await this.changed();
      return true;
    } catch (error) {
      if (error instanceof OutboxConflictError) return false;
      if (removed) throw error;
      row.error = error instanceof Error ? error.message : String(error);
      row.attempts++;
      // Relay rejections are explicit; all transport ambiguity keeps its id.
      const rejected = isRelayRejection(row.error, publishing);
      // Only the relay's answer to this publication settles delivery. A refusal
      // of a lookup or permission check says nothing about an earlier attempt.
      // After an earlier ambiguous attempt, the relay must also confirm absence:
      // it checks policy before recognising an id it already stored.
      let absent = !wasUncertain;
      if (rejected && publishing) {
        if (wasUncertain)
          try {
            absent = (await this.find(row)) === null;
          } catch {
            absent = false;
          }
        if (absent) row.deliveryUncertain = false;
      }
      if (
        rejected &&
        publishing &&
        absent &&
        ROOT_MISMATCH.test(row.error) &&
        row.message.parentEventId &&
        row.message.rootEventId &&
        !row.resolveRoot
      ) {
        // The captured root is wrong, so these bytes can never be stored. Take
        // the root from the relay's parent once; `signedEventIds` still guards
        // the rejected id and a second refusal is terminal.
        row.resolveRoot = true;
        row.signedEvent = undefined;
        row.state = "waiting";
        row.nextAttemptAt = this.now();
        await this.checkpoint(row);
        return false;
      }
      // Still possibly delivered: keep confirming instead of declaring failure.
      row.state = rejected && (!publishing || absent) ? "failed" : "waiting";
      row.nextAttemptAt = this.now() + retryDelay(row.attempts);
      await this.checkpoint(row);
      return false;
    }
  }
}
