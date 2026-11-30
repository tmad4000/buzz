import * as React from "react";
import { useLocation } from "@tanstack/react-router";
import { useAppNavigation } from "@/app/navigation/useAppNavigation";
import { deriveShellRoute } from "@/app/AppShell.helpers";
import { useCommunities } from "@/features/communities/useCommunities";
import { useChannelsQuery } from "@/features/channels/hooks";
import { useSendMessageMutation } from "@/features/messages/hooks";
import { OutboxContext } from "@/features/messages/outbox/OutboxProvider";
import { readForwardAudiences } from "@/features/forward-agent/audience";
import { useIdentityQuery } from "@/shared/api/hooks";
import { appBuild } from "@/shared/lib/appBuild";
import { QuickLine } from "./QuickLine";
import { useQuickLineVisit } from "./useQuickLineVisit";
import { selectedMessageText } from "./selectedMessageText";
import {
  FEEDBACK_REFERENCE,
  isBridgeRelay,
  PASEO_REFERENCE,
  QUICK_LINE_OFFERED,
} from "./bridgeReferences";
import {
  canShareSource,
  deliverQuickLine,
  prepareQuickLineDelivery,
  resolveDestination,
  type QuickLineSubmission,
} from "./delivery";
import type { Destination, QuickContext } from "./model";

export function GlobalQuickLine() {
  const { activeCommunity, reinitKey } = useCommunities();
  const identity = useIdentityQuery().data;
  const channels = useChannelsQuery().data ?? [];
  const publisher = useSendMessageMutation(null, identity);
  const outbox = React.useContext(OutboxContext);
  const navigation = useAppNavigation();
  const location = useLocation();
  const [slot, setSlot] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    const find = () =>
      setSlot(document.getElementById("quick-line-trigger-slot"));
    find();
    const observer = new MutationObserver(find);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  const readyIdentity =
    identity && !identity.locked && !identity.lost && !identity.resetFailed
      ? identity
      : undefined;
  const scope = JSON.stringify([
    activeCommunity?.id,
    readyIdentity?.pubkey,
    activeCommunity?.relayUrl,
    reinitKey,
    outbox.enabled,
    outbox.relayUrl,
    outbox.signerPubkey,
  ]);
  const isCurrentVisit = useQuickLineVisit(scope);
  const references = { paseo: PASEO_REFERENCE, feedback: FEEDBACK_REFERENCE };
  const readyScope = Boolean(
    activeCommunity &&
      isBridgeRelay(activeCommunity.relayUrl) &&
      outbox.enabled &&
      isBridgeRelay(outbox.relayUrl) &&
      outbox.signerPubkey === readyIdentity?.pubkey,
  );
  const targets = {
    paseo: resolveDestination(PASEO_REFERENCE, readyIdentity?.pubkey, channels),
    feedback: resolveDestination(
      FEEDBACK_REFERENCE,
      readyIdentity?.pubkey,
      channels,
    ),
  };
  const captureContext = (): QuickContext => {
    const route = deriveShellRoute(location.pathname);
    const search = location.search as Record<string, unknown>;
    // Only user-selected text and router-owned fields, serialized as quotation.
    // No DOM attributes, HTML, editor contents, hidden form fields or screenshot.
    const selected = route.selectedChannelId
      ? selectedMessageText(window.getSelection())
      : "";
    return {
      view: route.selectedView,
      version: appBuild.version,
      communityId: activeCommunity?.id,
      channelId: route.selectedChannelId ?? undefined,
      threadRootId:
        typeof search.threadRootId === "string"
          ? search.threadRootId
          : typeof search.thread === "string"
            ? search.thread
            : undefined,
      messageId:
        typeof search.messageId === "string" ? search.messageId : undefined,
      selectedText: selected.slice(0, 1600),
    };
  };
  const send = async (
    destination: Destination,
    submission: QuickLineSubmission,
  ) => {
    const target = targets[destination];
    const reference = references[destination];
    if (
      !activeCommunity ||
      !readyScope ||
      !readyIdentity ||
      !target ||
      !reference ||
      !QUICK_LINE_OFFERED.includes(destination) ||
      !outbox.relayUrl ||
      !isCurrentVisit()
    )
      throw new Error("Destination unavailable.");
    // Capture BOTH existing native-send and durable-outbox scope before awaits.
    // No fallback to a later selected community, account or outbox provider.
    const expectedScope = {
      // readyScope verified this is the bridge relay (by hash).
      relayUrl: outbox.relayUrl,
      signerPubkey: readyIdentity.pubkey,
    };
    const outboxScope = { ...expectedScope };
    const sourceChannelId =
      submission.context?.communityId === activeCommunity.id &&
      channels.some(
        (channel) =>
          channel.id === submission.context?.channelId && channel.isMember,
      )
        ? (submission.context.channelId ?? null)
        : null;
    const prepared = await prepareQuickLineDelivery(
      reference,
      target.id,
      readyIdentity.pubkey,
      sourceChannelId,
      submission,
      isCurrentVisit,
      (source, destinationId) =>
        readForwardAudiences(
          source,
          destinationId,
          expectedScope.signerPubkey,
          expectedScope.relayUrl,
        ),
    );
    return deliverQuickLine(
      {
        communityId: activeCommunity.id,
        signer: readyIdentity.pubkey,
        destination,
        channelId: target.id,
        content: prepared.content,
      },
      () =>
        isCurrentVisit()
          ? JSON.stringify([activeCommunity.id, readyIdentity.pubkey])
          : "retired",
      () =>
        publisher.mutateAsync({
          targetChannel: prepared.target,
          channelId: prepared.target.id,
          content: prepared.content,
          parentEventId: prepared.parentEventId,
          threadHeadId: prepared.threadHeadId,
          expectedScope,
          outbox: {
            attachments: [],
            scope: outboxScope,
            // The local QuickLine draft is cleared only after this promise
            // resolves with the actual accepted event, not durable admission.
            onQueued: () => {
              // Durable admission is not an accepted-event receipt.
            },
          },
        }),
    );
  };
  return (
    <QuickLine
      key={scope}
      scope={scope}
      communityId={activeCommunity?.id ?? "none"}
      viewer={readyIdentity?.pubkey ?? "anonymous"}
      triggerTarget={slot}
      destinations={{
        paseo: {
          channelId: targets.paseo?.id ?? "",
          available: Boolean(targets.paseo && readyScope),
        },
        feedback: {
          channelId: targets.feedback?.id ?? "",
          available: Boolean(
            QUICK_LINE_OFFERED.includes("feedback") &&
              targets.feedback &&
              readyScope,
          ),
        },
      }}
      offered={QUICK_LINE_OFFERED}
      captureContext={captureContext}
      mayShareSource={(destination, context) =>
        context.communityId === activeCommunity?.id &&
        canShareSource(
          channels.find((channel) => channel.id === context.channelId),
          targets[destination],
        )
      }
      send={send}
      openThread={(channelId, eventId) =>
        channelId && isCurrentVisit()
          ? navigation.goChannel(
              channelId,
              eventId
                ? { thread: eventId, messageId: eventId, threadRootId: eventId }
                : undefined,
            )
          : Promise.resolve(false)
      }
    />
  );
}
