import * as React from "react";
import { UserMessageNotice } from "@/shared/messages/UserMessageNotice";

import type { useMediaUpload } from "@/features/messages/lib/useMediaUpload";
import { ComposerAttachments } from "@/features/messages/ui/ComposerAttachments";

type ComposerMedia = Pick<
  ReturnType<typeof useMediaUpload>,
  | "isUploading"
  | "cancelUpload"
  | "originalUrlByUrl"
  | "pendingImeta"
  | "removeAttachment"
  | "revertAttachment"
  | "setUploadState"
  | "uploadEditedAttachment"
  | "uploadState"
  | "uploadingCount"
  | "uploadingPreviews"
>;

type ForumComposerMediaStatusProps = {
  disabled?: boolean;
  media: ComposerMedia;
};

export function ForumComposerMediaStatus({
  disabled = false,
  media,
}: ForumComposerMediaStatusProps) {
  const handleEditSave = React.useCallback(
    async (url: string, bytes: Uint8Array) => {
      if (disabled) return;
      await media.uploadEditedAttachment(url, bytes);
    },
    [disabled, media.uploadEditedAttachment],
  );
  const guard = React.useCallback(
    <T,>(callback: (value: T) => void) =>
      (value: T) => {
        if (!disabled) callback(value);
      },
    [disabled],
  );

  return (
    <>
      {media.uploadState.status === "error" && media.uploadState.message ? (
        <UserMessageNotice
          className="mb-2"
          message={media.uploadState.message}
          onDismiss={
            disabled
              ? undefined
              : () => media.setUploadState({ status: "idle" })
          }
          testId="composer-upload-error"
        />
      ) : null}

      {(media.pendingImeta.length > 0 || media.isUploading) && (
        <div className="mb-2 flex items-center gap-2">
          <ComposerAttachments
            attachments={media.pendingImeta}
            isUploading={media.isUploading}
            onCancelUpload={guard(media.cancelUpload)}
            onEditSave={handleEditSave}
            onRemove={guard(media.removeAttachment)}
            onRevert={guard(media.revertAttachment)}
            originalUrlByUrl={media.originalUrlByUrl}
            uploadingCount={media.uploadingCount}
            uploadingPreviews={media.uploadingPreviews}
          />
        </div>
      )}
    </>
  );
}
