import * as React from "react";
import { setLocalStorageItemWithRecovery } from "@/shared/lib/localStorageQuota";
import { parseReplyReadMode, type ReplyReadMode } from "./replyReadState";

const MODE_CHANGED = "buzz:reply-read-mode-changed";

export function useReplyReadMode(key: string | null) {
  const subscribe = React.useCallback(
    (listener: () => void) => {
      if (!key) return () => {};
      function changed(event: Event) {
        if (event instanceof StorageEvent) {
          if (event.key !== null && event.key !== key) return;
        } else if ((event as CustomEvent<string>).detail !== key) return;
        listener();
      }
      window.addEventListener("storage", changed);
      window.addEventListener(MODE_CHANGED, changed);
      return () => {
        window.removeEventListener("storage", changed);
        window.removeEventListener(MODE_CHANGED, changed);
      };
    },
    [key],
  );

  const getMode = React.useCallback((): ReplyReadMode => {
    try {
      return key
        ? parseReplyReadMode(window.localStorage.getItem(key))
        : "explicit";
    } catch {
      return "explicit";
    }
  }, [key]);

  const mode = React.useSyncExternalStore(subscribe, getMode);
  const save = React.useCallback(
    (next: ReplyReadMode) => {
      if (!key || !setLocalStorageItemWithRecovery(key, next)) return false;
      window.dispatchEvent(new CustomEvent(MODE_CHANGED, { detail: key }));
      return true;
    },
    [key],
  );

  return { mode, save };
}
