import * as React from "react";

import { hasActiveEscapeSurface } from "@/shared/hooks/escapeSurfaces";
import { hasPrimaryShortcutModifier } from "@/shared/lib/platform";

/**
 * Shift+Escape marks everything read. Plain Escape only ever closes or collapses
 * something; it must never acknowledge unread messages.
 */
export function useMarkAllReadShortcut(markAllChannelsRead: () => void) {
  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || !event.shiftKey) return;
      if (event.defaultPrevented) return;
      if (hasPrimaryShortcutModifier(event) || event.altKey) return;
      // A closable foreground surface owns Escape while it is open.
      if (hasActiveEscapeSurface()) return;
      event.preventDefault();
      markAllChannelsRead();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [markAllChannelsRead]);
}
