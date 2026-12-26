import * as React from "react";
import { toast } from "sonner";
import { isThreadReply } from "@/features/messages/lib/threading";
import type { TimelineMessage } from "@/features/messages/types";
import { KIND_SYSTEM_MESSAGE } from "@/shared/constants/kinds";

type Input = {
  activeChannelId: string | null;
  channelIsCovered: boolean;
  currentPubkey?: string | null;
  editTarget: { id: string; isThreadReply: boolean } | null;
  isSinglePanelView: boolean;
  mainMessages: TimelineMessage[];
  onCloseThread: () => void;
  onEdit?: (message: TimelineMessage) => void;
  threadHeadMessage: TimelineMessage | null;
  threadMessages: TimelineMessage[];
  useFocusThreadDrawer: boolean;
};

function clientId(message: TimelineMessage) {
  return message.tags?.find(([name]) => name === "client_msg_id")?.[1];
}

type DeferredEdit = {
  channel: string | null;
  thread: string | undefined;
  author: string;
  clientId: string;
  editor: HTMLElement;
  fromThread: boolean;
};

export function useRoutedMessageEdit({
  activeChannelId,
  channelIsCovered,
  currentPubkey,
  editTarget,
  isSinglePanelView,
  mainMessages,
  onCloseThread,
  onEdit,
  threadHeadMessage,
  threadMessages,
  useFocusThreadDrawer,
}: Input) {
  const pendingMainEditRef = React.useRef<TimelineMessage | null>(null);
  const editTargetRef = React.useRef(editTarget);
  editTargetRef.current = editTarget;
  const contextRef = React.useRef({
    channelId: activeChannelId,
    threadId: threadHeadMessage?.id,
  });
  const context = {
    channelId: activeChannelId,
    threadId: threadHeadMessage?.id,
  };
  if (
    contextRef.current.channelId !== context.channelId ||
    (contextRef.current.threadId &&
      context.threadId &&
      contextRef.current.threadId !== context.threadId)
  )
    pendingMainEditRef.current = null;
  contextRef.current = context;

  const [deferred, setDeferred] = React.useState<DeferredEdit | null>(null);
  const findLastOwn = React.useCallback(
    (messages: TimelineMessage[]) => {
      if (!onEdit || !currentPubkey) return null;
      return messages.reduce<TimelineMessage | null>(
        (best, message) =>
          message.kind === KIND_SYSTEM_MESSAGE ||
          message.pubkey !== currentPubkey ||
          (best &&
            (message.createdAt < best.createdAt ||
              (message.createdAt === best.createdAt &&
                (message.localSendSequence ?? 0) <
                  (best.localSendSequence ?? 0))))
            ? best
            : message,
        null,
      );
    },
    [currentPubkey, onEdit],
  );
  const routeEdit = React.useCallback(
    (message: TimelineMessage) => {
      const current = editTargetRef.current;
      if (
        current &&
        current.id !== message.id &&
        current.isThreadReply !== isThreadReply(message.tags ?? [])
      ) {
        pendingMainEditRef.current = null;
        toast.info("Finish or cancel your edit first.");
        return false;
      }
      if (current?.id === message.id) {
        pendingMainEditRef.current = null;
        onEdit?.(message);
        return true;
      }
      if (
        !isThreadReply(message.tags ?? []) &&
        (isSinglePanelView || useFocusThreadDrawer)
      ) {
        pendingMainEditRef.current = message;
        onCloseThread();
        return true;
      }
      onEdit?.(message);
      return Boolean(onEdit);
    },
    [isSinglePanelView, onCloseThread, onEdit, useFocusThreadDrawer],
  );
  const editLatest = React.useCallback(
    (messages: TimelineMessage[], fromThread: boolean) => {
      // A second press cancels the queued edit. Starting a new wait here
      // would let a held key keep the request alive after the deadline.
      if (deferred) {
        setDeferred(null);
        return true;
      }
      const target = findLastOwn(messages);
      if (!target) return false;
      if (!target.pending) return routeEdit(target);

      // The projected row already belongs to the author, but its local id
      // cannot be edited on the relay. Never fall back to an older message.
      const id = clientId(target);
      const editor = document.activeElement;
      if (
        !id ||
        !currentPubkey ||
        !(editor instanceof HTMLElement) ||
        !editor.isContentEditable
      )
        return false;
      setDeferred({
        channel: activeChannelId,
        thread: threadHeadMessage?.id,
        author: currentPubkey,
        clientId: id,
        editor,
        fromThread,
      });
      return true;
    },
    [
      activeChannelId,
      currentPubkey,
      deferred,
      findLastOwn,
      routeEdit,
      threadHeadMessage?.id,
    ],
  );
  React.useEffect(() => {
    if (!deferred) return;
    const cancel = () => setDeferred(null);
    const editor = deferred.editor;
    const timer = window.setTimeout(cancel, 5000);
    editor.addEventListener("blur", cancel);
    editor.addEventListener("beforeinput", cancel);
    editor.addEventListener("keydown", cancel);
    return () => {
      window.clearTimeout(timer);
      editor.removeEventListener("blur", cancel);
      editor.removeEventListener("beforeinput", cancel);
      editor.removeEventListener("keydown", cancel);
    };
  }, [deferred]);

  React.useEffect(() => {
    if (!deferred) return;
    if (
      editTarget ||
      deferred.channel !== activeChannelId ||
      deferred.thread !== threadHeadMessage?.id ||
      deferred.author !== currentPubkey ||
      document.activeElement !== deferred.editor ||
      deferred.editor.textContent ||
      deferred.editor.querySelector("img, [contenteditable=false]")
    ) {
      setDeferred(null);
      return;
    }
    const messages = deferred.fromThread
      ? threadHeadMessage
        ? [threadHeadMessage, ...threadMessages]
        : threadMessages
      : mainMessages;
    const acknowledged = messages.find(
      (message) =>
        !message.pending &&
        message.pubkey === deferred.author &&
        message.kind !== KIND_SYSTEM_MESSAGE &&
        clientId(message) === deferred.clientId,
    );
    if (acknowledged) {
      setDeferred(null);
      routeEdit(acknowledged);
    }
  }, [
    activeChannelId,
    currentPubkey,
    deferred,
    editTarget,
    mainMessages,
    routeEdit,
    threadHeadMessage,
    threadMessages,
  ]);

  const handleEditLastOwnMainMessage = React.useCallback(
    () => editLatest(mainMessages, false),
    [editLatest, mainMessages],
  );
  const handleEditLastOwnThreadMessage = React.useCallback(
    () =>
      editLatest(
        threadHeadMessage
          ? [threadHeadMessage, ...threadMessages]
          : threadMessages,
        true,
      ),
    [editLatest, threadHeadMessage, threadMessages],
  );
  React.useEffect(() => {
    const pending = pendingMainEditRef.current;
    if (!pending || isSinglePanelView || channelIsCovered) return;
    pendingMainEditRef.current = null;
    onEdit?.(pending);
  }, [channelIsCovered, isSinglePanelView, onEdit]);
  return {
    handleEditLastOwnMainMessage,
    handleEditLastOwnThreadMessage,
    routeEdit,
  };
}
