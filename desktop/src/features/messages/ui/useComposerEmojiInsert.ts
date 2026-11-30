import type { Editor } from "@tiptap/core";
import * as React from "react";
import type { CustomEmoji } from "@/shared/lib/remarkCustomEmoji";
import { CUSTOM_EMOJI_NODE_NAME } from "@/features/messages/lib/customEmojiNode";

/** Insert a picked emoji: a known :shortcode: becomes a custom-emoji node. */
export function useComposerEmojiInsert(
  editor: Editor | null,
  customEmoji: readonly CustomEmoji[],
  onInserted: () => void,
) {
  return React.useCallback(
    (emoji: string) => {
      if (!editor) return;
      const match = /^:([^:\s]+):$/.exec(emoji);
      const shortcode = match?.[1]?.toLowerCase();
      const known =
        shortcode &&
        customEmoji.some((e) => e.shortcode.toLowerCase() === shortcode);
      if (known && shortcode) {
        editor
          .chain()
          .focus()
          .insertContent({
            type: CUSTOM_EMOJI_NODE_NAME,
            attrs: {
              shortcode,
              src:
                customEmoji.find((e) => e.shortcode.toLowerCase() === shortcode)
                  ?.url ?? "",
            },
          })
          .insertContent(" ")
          .run();
      } else {
        editor.chain().focus().insertContent(emoji).run();
      }
      onInserted();
    },
    [editor, customEmoji, onInserted],
  );
}
