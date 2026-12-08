import * as React from "react";

import {
  AUXILIARY_PANEL_DEFAULT_WIDTH_PX,
  AUXILIARY_PANEL_MIN_WIDTH_PX,
  getAuxiliaryPanelMaxWidth,
} from "@/shared/layout/AuxiliaryPanel";

const THREAD_PANEL_WIDTH_SESSION_KEY = "buzz.desktop.thread-panel-width";

type ThreadPanelWidthOptions = {
  defaultWidthPx?: number;
  minWidthPx?: number;
  sessionKey?: string;
};

function getViewportWidth(): number {
  return typeof window === "undefined" ? 0 : window.innerWidth;
}

/**
 * Clamp the stored panel width for the current viewport.
 *
 * The upper bound grows with the viewport (see {@link clampAuxiliaryPanelWidth}) so
 * the pane can expand on ultrawide displays. `AuxiliaryPanelShell` additionally
 * clamps the rendered width to `calc(100% - MIN)` at paint time, so a stored width
 * larger than the current viewport never collapses the main pane.
 */
function clampThreadPanelWidth(width: number, minWidthPx: number): number {
  return Math.max(
    minWidthPx,
    Math.min(getAuxiliaryPanelMaxWidth(getViewportWidth()), width),
  );
}

function getInitialThreadPanelWidth({
  defaultWidthPx,
  minWidthPx,
  sessionKey,
}: Required<ThreadPanelWidthOptions>): number {
  if (typeof window === "undefined") {
    return defaultWidthPx;
  }

  try {
    // Survives relaunch/update. The pre-11.5 per-session value is the user's
    // own earlier choice: carry it over once, unclamped.
    let raw = window.localStorage.getItem(sessionKey);
    if (raw === null) {
      const legacy = window.sessionStorage.getItem(sessionKey);
      if (legacy !== null) {
        window.localStorage.setItem(sessionKey, legacy);
        // Once carried over it must not be re-adopted after a later reset.
        window.sessionStorage.removeItem(sessionKey);
        raw = legacy;
      }
    }
    if (!raw) {
      return defaultWidthPx;
    }

    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      return defaultWidthPx;
    }

    return clampThreadPanelWidth(parsed, minWidthPx);
  } catch {
    return defaultWidthPx;
  }
}

export function useThreadPanelWidth(
  availableWidthPx?: number,
  options: ThreadPanelWidthOptions = {},
) {
  const defaultWidthPx =
    options.defaultWidthPx ?? AUXILIARY_PANEL_DEFAULT_WIDTH_PX;
  const minWidthPx = options.minWidthPx ?? AUXILIARY_PANEL_MIN_WIDTH_PX;
  const sessionKey = options.sessionKey ?? THREAD_PANEL_WIDTH_SESSION_KEY;
  const getAvailableWidth = React.useCallback(
    () => availableWidthPx ?? getViewportWidth(),
    [availableWidthPx],
  );
  const [widthPx, setWidthPx] = React.useState<number>(() =>
    getInitialThreadPanelWidth({ defaultWidthPx, minWidthPx, sessionKey }),
  );
  const [isResizing, setIsResizing] = React.useState(false);
  // Only a width the user chose is persisted. A viewport clamp or the default
  // at mount must never overwrite (or freeze in) a stored preference.
  const userChoseWidthRef = React.useRef(false);

  React.useEffect(() => {
    if (typeof window === "undefined" || !userChoseWidthRef.current) {
      return;
    }

    // Persist only settled widths, not every pointer-move frame of a drag.
    if (isResizing) return;
    userChoseWidthRef.current = false;
    try {
      if (widthPx === defaultWidthPx) {
        window.localStorage.removeItem(sessionKey);
      } else {
        window.localStorage.setItem(sessionKey, String(widthPx));
      }
    } catch {
      // Ignore storage failures and keep in-memory width for this session.
    }
  }, [defaultWidthPx, isResizing, sessionKey, widthPx]);

  const onResizeStart = React.useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();

      const startX = event.clientX;
      const startWidth = widthPx;
      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      setIsResizing(true);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const deltaX = startX - moveEvent.clientX;
        const nextWidth = Math.max(
          minWidthPx,
          Math.min(
            getAuxiliaryPanelMaxWidth(getAvailableWidth()),
            startWidth + deltaX,
          ),
        );
        userChoseWidthRef.current = true;
        setWidthPx(nextWidth);
      };

      const handlePointerEnd = () => {
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        setIsResizing(false);
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerEnd);
        window.removeEventListener("pointercancel", handlePointerEnd);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerEnd);
      window.addEventListener("pointercancel", handlePointerEnd);
    },
    [getAvailableWidth, minWidthPx, widthPx],
  );

  const onResetWidth = React.useCallback(() => {
    // Clear the stored preference directly: when the width is already the
    // default, the state update is a no-op and the effect would not run.
    try {
      window.localStorage.removeItem(sessionKey);
      window.sessionStorage.removeItem(sessionKey);
    } catch {
      // Ignore storage failures; the in-memory width still resets.
    }
    setWidthPx(defaultWidthPx);
  }, [defaultWidthPx, sessionKey]);

  return {
    canReset: widthPx !== defaultWidthPx,
    isResizing,
    onResetWidth,
    onResizeStart,
    widthPx,
  };
}
