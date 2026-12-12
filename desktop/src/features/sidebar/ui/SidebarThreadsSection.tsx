import * as React from "react";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useLocation } from "@tanstack/react-router";
import { MessagesSquare, X } from "lucide-react";
import { toast } from "sonner";

import { useAppNavigation } from "@/app/navigation/useAppNavigation";
import {
  type SidebarThreadPin,
  threadPinDisplayTitle,
  threadPinUnreadCount,
} from "@/features/sidebar/lib/sidebarThreadPins";
import { useSidebarThreadCounts } from "@/features/sidebar/lib/useSidebarThreadCounts";
import { useSidebarThreadPins } from "@/features/sidebar/lib/useSidebarThreadPins";
import { ChannelSectionHeader } from "@/features/sidebar/ui/CustomChannelSection";
import { deferMenuAction } from "@/features/sidebar/ui/sidebarMenuHelpers";
import type { Channel } from "@/shared/api/types";
import { cn } from "@/shared/lib/cn";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar";

const LIST_TEST_ID = "pinned-threads-list";

/** The open channel thread, from the channel route (`/channels/:id?thread=`). */
export function useOpenChannelThread() {
  return useLocation({
    select: (location) => {
      const match = /^\/channels\/([^/]+)$/.exec(location.pathname);
      const thread = (location.search as Record<string, unknown>).thread;
      return match && typeof thread === "string" && thread
        ? `${decodeURIComponent(match[1])}\n${thread}`
        : null;
    },
  });
}

export function unreadRepliesLabel(count: number) {
  return count === 1 ? "1 new reply" : `${count} new replies`;
}

/**
 * Personal pinned threads ("Threads", under Starred). Opening an entry shows
 * the existing full-thread view in its channel, so replies go to that thread.
 * Keyboard: Enter/Space open, F2 rename, Alt+↑/↓ reorder, Delete unpin; the
 * context menu offers the same actions, and pointer drag reorders.
 */
export function SidebarThreadsSection({ channels }: { channels: Channel[] }) {
  const { pins, unpin, restore, rename, move, observe, markSeen } =
    useSidebarThreadPins();
  const openKey = useOpenChannelThread();
  const openThreadId = openKey ? openKey.split("\n")[1] : null;
  const openPinnedId =
    openKey && pins.some((pin) => `${pin.channelId}\n${pin.id}` === openKey)
      ? openThreadId
      : null;
  useSidebarThreadCounts({
    pins,
    openThreadId: openPinnedId,
    observe,
    markSeen,
  });
  const { goChannel } = useAppNavigation();
  const [collapsed, setCollapsed] = React.useState(false);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const channelNames = React.useMemo(
    () => new Map(channels.map((channel) => [channel.id, channel.name])),
    [channels],
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const focusRow = React.useCallback((id: string | null) => {
    requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const target = id
        ? list.querySelector<HTMLElement>(
            `[data-thread-pin-id="${cssEscape(id)}"]`,
          )
        : null;
      (
        target ??
        list
          .closest("[data-sidebar='group']")
          ?.querySelector<HTMLElement>(
            `[data-testid="${LIST_TEST_ID}-section-label"]`,
          )
      )?.focus();
    });
  }, []);

  const open = React.useCallback(
    (pin: SidebarThreadPin) => {
      void goChannel(pin.channelId, { thread: pin.id });
    },
    [goChannel],
  );
  const unpinAndRefocus = React.useCallback(
    (pin: SidebarThreadPin) => {
      const index = pins.findIndex((item) => item.id === pin.id);
      const neighbour = pins[index + 1] ?? pins[index - 1] ?? null;
      if (!unpin(pin.id)) return;
      focusRow(neighbour?.id ?? null);
      // Unpinning drops the personal title and position; offer them back.
      toast.success(`Unpinned ${threadPinDisplayTitle(pin)}`, {
        action: { label: "Undo", onClick: () => restore(pin, index) },
      });
    },
    [focusRow, pins, restore, unpin],
  );
  const moveBy = React.useCallback(
    (pin: SidebarThreadPin, delta: number) => {
      const index = pins.findIndex((item) => item.id === pin.id);
      move(pin.id, index + delta);
      focusRow(pin.id);
    },
    [focusRow, move, pins],
  );

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const to = pins.findIndex((pin) => pin.id === over.id);
    if (to >= 0) move(String(active.id), to);
  };

  if (pins.length === 0) return null;
  const contentId = `sidebar-${LIST_TEST_ID}`;
  const hasUnread = pins.some((pin) => threadPinUnreadCount(pin) > 0);

  return (
    <SidebarGroup
      className="group/sidebar-section select-none"
      data-has-unread={hasUnread || undefined}
    >
      <ChannelSectionHeader
        actions={null}
        contentId={contentId}
        isCollapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((value) => !value)}
        testId={LIST_TEST_ID}
        title="Threads"
      />
      {!collapsed ? (
        <SidebarGroupContent id={contentId}>
          <DndContext
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
            sensors={sensors}
          >
            <SortableContext
              items={pins.map((pin) => pin.id)}
              strategy={verticalListSortingStrategy}
            >
              <SidebarMenu data-testid={LIST_TEST_ID} ref={listRef}>
                {pins.map((pin, index) => (
                  <PinnedThreadRow
                    channelName={channelNames.get(pin.channelId) ?? null}
                    isFirst={index === 0}
                    isLast={index === pins.length - 1}
                    isOpen={openKey === `${pin.channelId}\n${pin.id}`}
                    isRenaming={renamingId === pin.id}
                    key={pin.id}
                    onMove={(delta) => moveBy(pin, delta)}
                    onOpen={() => open(pin)}
                    onRename={(title) => {
                      if (title !== null) rename(pin.id, title);
                      setRenamingId(null);
                      focusRow(pin.id);
                    }}
                    onStartRename={() => setRenamingId(pin.id)}
                    onUnpin={() => unpinAndRefocus(pin)}
                    pin={pin}
                  />
                ))}
              </SidebarMenu>
            </SortableContext>
          </DndContext>
        </SidebarGroupContent>
      ) : null}
    </SidebarGroup>
  );
}

function cssEscape(value: string) {
  return globalThis.CSS?.escape
    ? globalThis.CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");
}

function PinnedThreadRow({
  channelName,
  isFirst,
  isLast,
  isOpen,
  isRenaming,
  onMove,
  onOpen,
  onRename,
  onStartRename,
  onUnpin,
  pin,
}: {
  channelName: string | null;
  isFirst: boolean;
  isLast: boolean;
  isOpen: boolean;
  isRenaming: boolean;
  onMove: (delta: number) => void;
  onOpen: () => void;
  /** null cancels. */
  onRename: (title: string | null) => void;
  onStartRename: () => void;
  onUnpin: () => void;
  pin: SidebarThreadPin;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: pin.id, disabled: isRenaming });
  const title = threadPinDisplayTitle(pin);
  const unread = threadPinUnreadCount(pin);
  const subtitle = channelName ? `#${channelName}` : "Channel unavailable";
  const unreadId = React.useId();

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.metaKey || event.ctrlKey) return;
    if (event.key === "F2" && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      onStartRename();
    } else if (
      event.altKey &&
      !event.shiftKey &&
      (event.key === "ArrowUp" || event.key === "ArrowDown")
    ) {
      event.preventDefault();
      if (event.key === "ArrowUp" ? !isFirst : !isLast)
        onMove(event.key === "ArrowUp" ? -1 : 1);
    } else if (
      (event.key === "Delete" || event.key === "Backspace") &&
      !event.altKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      onUnpin();
    }
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={isRenaming}>
        <SidebarMenuItem
          className={cn(
            "touch-none transition-opacity",
            isDragging && "opacity-30",
          )}
          data-testid={`pinned-thread-${pin.id}`}
          ref={setNodeRef}
          style={{
            transform: CSS.Transform.toString(transform),
            transition,
          }}
          {...listeners}
        >
          {isRenaming ? (
            <RenameField
              defaultValue={title}
              label={`Rename pinned thread ${title}`}
              onDone={onRename}
            />
          ) : (
            <>
              <SidebarMenuButton
                aria-current={isOpen ? "page" : undefined}
                aria-describedby={unread > 0 ? unreadId : undefined}
                aria-keyshortcuts="F2 Alt+ArrowUp Alt+ArrowDown Delete"
                className={cn(
                  "h-auto min-h-8 items-start py-1 pr-7",
                  unread > 0 && "font-semibold",
                )}
                data-thread-pin-id={pin.id}
                isActive={isOpen}
                onClick={onOpen}
                onKeyDown={onKeyDown}
                type="button"
              >
                <MessagesSquare aria-hidden className="mt-0.5 shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{title}</span>
                  <span className="truncate text-xs font-normal text-sidebar-foreground/60">
                    {subtitle}
                  </span>
                </span>
                {unread > 0 ? (
                  <span
                    aria-hidden
                    className="ml-auto shrink-0 rounded-full bg-primary px-1.5 text-xs font-medium tabular-nums text-primary-foreground"
                    data-testid={`pinned-thread-unread-${pin.id}`}
                  >
                    {unread > 99 ? "99+" : unread}
                  </span>
                ) : null}
              </SidebarMenuButton>
              {unread > 0 ? (
                <span className="sr-only" id={unreadId}>
                  {unreadRepliesLabel(unread)}
                </span>
              ) : null}
              <SidebarMenuAction
                aria-label={`Unpin ${title} from sidebar`}
                data-testid={`pinned-thread-unpin-${pin.id}`}
                onClick={onUnpin}
                showOnHover
                title="Unpin from sidebar"
                type="button"
              >
                <X aria-hidden />
              </SidebarMenuAction>
            </>
          )}
        </SidebarMenuItem>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => deferMenuAction(onOpen)}>
          Open thread
        </ContextMenuItem>
        {/* Deferred: the menu restores focus on close, which would blur
            (and commit) a rename field mounted in the same tick. */}
        <ContextMenuItem onSelect={() => deferMenuAction(onStartRename)}>
          Rename…
        </ContextMenuItem>
        <ContextMenuItem
          disabled={isFirst}
          onSelect={() => deferMenuAction(() => onMove(-1))}
        >
          Move up
        </ContextMenuItem>
        <ContextMenuItem
          disabled={isLast}
          onSelect={() => deferMenuAction(() => onMove(1))}
        >
          Move down
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => deferMenuAction(onUnpin)}>
          Unpin from sidebar
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function RenameField({
  defaultValue,
  label,
  onDone,
}: {
  defaultValue: string;
  label: string;
  onDone: (title: string | null) => void;
}) {
  const done = React.useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      aria-label={label}
      // biome-ignore lint/a11y/noAutofocus: rename is an explicit user action
      autoFocus
      className="h-8 w-full rounded-md border border-sidebar-border bg-sidebar px-2 text-sm text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      data-testid="pinned-thread-rename-input"
      defaultValue={defaultValue}
      maxLength={240}
      onBlur={(event) => finish(event.currentTarget.value)}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        }
      }}
      type="text"
    />
  );
}
