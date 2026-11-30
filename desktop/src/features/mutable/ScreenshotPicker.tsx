import { type RefObject, useCallback, useEffect, useState } from "react";

const MAX_SCREENSHOTS = 4;
const MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

export type Screenshot = { id: string; file: File };

export function readScreenshot({ file }: Screenshot): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result.slice(reader.result.indexOf(",") + 1));
      } else {
        reject(new Error(`Could not read ${file.name}.`));
      }
    };
    reader.onerror = reader.onabort = () => {
      reject(new Error(`Could not read ${file.name}.`));
    };
    reader.readAsDataURL(file);
  });
}

function Thumbnail({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url ? <img src={url} alt="" /> : null;
}

export function ScreenshotPicker({
  files,
  onChange,
  prompt,
  disabled,
}: {
  files: Screenshot[];
  onChange: (files: Screenshot[]) => void;
  prompt: RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
}) {
  const [error, setError] = useState("");

  const add = useCallback(
    (incoming: File[]) => {
      if (files.length + incoming.length > MAX_SCREENSHOTS) {
        setError(`Attach up to ${MAX_SCREENSHOTS} screenshots.`);
      } else if (incoming.some((file) => !IMAGE_TYPES.includes(file.type))) {
        setError("Choose PNG, JPEG, or WebP images.");
      } else if (incoming.some((file) => !file.size || file.size > MAX_BYTES)) {
        setError("Choose non-empty images up to 8 MB each.");
      } else {
        onChange([
          ...files,
          ...incoming.map((file) => ({ file, id: crypto.randomUUID() })),
        ]);
        setError("");
      }
    },
    [files, onChange],
  );

  useEffect(() => {
    const input = prompt.current;
    if (!input || disabled) return;
    function paste(event: ClipboardEvent) {
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const files = Array.from(clipboard.files);
      const images = (
        files.length
          ? files
          : Array.from(clipboard.items)
              .filter((item) => item.kind === "file")
              .map((item) => item.getAsFile())
      ).filter((file): file is File => !!file?.type.startsWith("image/"));
      if (!images.length) return;
      add(images);
      // Preserve text when the clipboard supplies both text and an image.
      if (!clipboard.getData("text/plain")) event.preventDefault();
    }
    input.addEventListener("paste", paste);
    return () => input.removeEventListener("paste", paste);
  }, [add, disabled, prompt]);

  return (
    <div>
      <label htmlFor="mutable-screenshots">Screenshots</label>
      <input
        id="mutable-screenshots"
        type="file"
        accept={IMAGE_TYPES.join(",")}
        multiple
        disabled={disabled}
        aria-describedby="mutable-screenshot-help"
        onChange={(event) => {
          const selected = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (selected.length) add(selected);
        }}
      />
      <p id="mutable-screenshot-help">
        Choose images or paste a screenshot into your prompt. Attached images
        are sent to Codex when you submit.
      </p>
      {error && <p role="status">{error}</p>}
      {files.length > 0 && (
        <ul className="mutable-attachments" aria-label="Attached screenshots">
          {files.map(({ id, file }, index) => (
            <li key={id}>
              <Thumbnail file={file} />
              <span>{file.name}</span>
              <button
                aria-label={`Remove screenshot ${index + 1}: ${file.name}`}
                type="button"
                disabled={disabled}
                onClick={() => {
                  onChange(files.filter((item) => item.id !== id));
                  setError("");
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
