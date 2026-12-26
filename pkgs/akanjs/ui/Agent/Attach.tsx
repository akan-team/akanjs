"use client";
import { cn, resolveServerUrl } from "akanjs/client";
import { useRef } from "react";
import { AiOutlineClose, AiOutlinePaperClip } from "react-icons/ai";
import type { MessageAttachment } from "use-agentic";

interface AttachProps {
  className?: string;
  label: string;
  onPick: (files: File[]) => void;
}

export const Attach = ({ className, label, onPick }: AttachProps) => {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        aria-label={label}
        className={cn("shrink-0 text-foreground/60 hover:text-foreground", className)}
        onClick={() => ref.current?.click()}
        title={label}
        type="button"
      >
        <AiOutlinePaperClip />
      </button>
      <input
        className="hidden"
        multiple
        onChange={(event) => {
          onPick([...(event.target.files ?? [])]);
          // Cleared so picking the same file twice in a row fires a second change event.
          event.target.value = "";
        }}
        ref={ref}
        type="file"
      />
    </>
  );
};

interface RemoveChipProps {
  label?: string;
  onClick: () => void;
}

const RemoveChip = ({ label, onClick }: RemoveChipProps) => (
  <button aria-label={label} className="text-foreground/60 hover:text-foreground" onClick={onClick} type="button">
    <AiOutlineClose />
  </button>
);

export interface ChipsProps {
  className?: string;
  // Host-supplied, so the preview is read defensively: a chip that throws takes the whole transcript down.
  attachments: readonly MessageAttachment[];
  /** Omitted for a sent message: what is already on the wire cannot be taken back. */
  onRemove?: (index: number) => void;
  removeLabel?: string;
  /** Files still being read, drawn as placeholders beside the staged ones. */
  pending?: number;
  pendingLabel?: string;
  onRemovePending?: (index: number) => void;
}

export const Chips = ({
  className,
  attachments,
  onRemove,
  removeLabel,
  pending = 0,
  pendingLabel,
  onRemovePending,
}: ChipsProps) => (
  <div className={cn("flex flex-wrap gap-1", className)}>
    {attachments.map((attachment, idx) => (
      <span
        className="flex items-center gap-1 rounded-field bg-muted px-2 py-0.5 text-xs"
        key={`${attachment.name}-${idx}`}
      >
        {(attachment.data || attachment.url) && attachment.mimeType?.startsWith("image/") ? (
          <img
            alt={attachment.name}
            className="size-6 rounded-field object-cover"
            src={
              attachment.data
                ? `data:${attachment.mimeType};base64,${attachment.data}`
                : resolveServerUrl(attachment.url ?? "")
            }
          />
        ) : null}
        <span className="max-w-32 truncate">{attachment.name}</span>
        {onRemove ? <RemoveChip label={removeLabel} onClick={() => onRemove(idx)} /> : null}
      </span>
    ))}
    {Array.from({ length: pending }, (_, idx) => (
      <span
        className="flex animate-pulse items-center gap-1 rounded-field bg-muted px-2 py-0.5 text-xs text-foreground/60"
        key={`pending-${idx}`}
      >
        <AiOutlinePaperClip />
        <span className="max-w-32 truncate">{pendingLabel}</span>
        {onRemovePending ? <RemoveChip label={removeLabel} onClick={() => onRemovePending(idx)} /> : null}
      </span>
    ))}
  </div>
);
