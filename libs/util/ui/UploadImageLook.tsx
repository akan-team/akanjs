"use client";
import { usePage } from "@libs/util/client";
import { cn } from "akanjs/client";
import type { ProtoLightFile } from "akanjs/constant";
import { Image } from "akanjs/ui";
import type { ReactNode } from "react";
import { BiImageAdd, BiLoaderAlt } from "react-icons/bi";

import { formatBytes } from "../common/formatBytes";
import type { useFileDrop } from "../webkit/useFileDrop";
import { EmptyUpload, Progress } from "./UploadParts";

interface UploadImageLookProps {
  className?: string;
  file: ProtoLightFile | null;
  roundedClassName: string;
  isSending: boolean;
  isDragging: boolean;
  isLocked: boolean;
  failedText: string;
  dropProps: ReturnType<typeof useFileDrop>["dropProps"];
  onSelect: (anchor: HTMLElement) => void;
}

interface UploadImageRowProps extends UploadImageLookProps {
  /** The buttons that change the picture or take it out. */
  actions: ReactNode;
}

export const UploadImageRow = ({
  className,
  file,
  roundedClassName,
  isSending,
  isDragging,
  isLocked,
  failedText,
  dropProps,
  onSelect,
  actions,
}: UploadImageRowProps) => {
  const { l } = usePage();
  const isUploading = file?.status === "uploading";
  const isFailed = file?.status === "failed";
  const isBusy = isUploading || isSending;
  return file?.status === "active" || isFailed ? (
    <div
      aria-busy={isBusy || undefined}
      {...dropProps}
      className={cn(
        "flex w-full items-center gap-3 rounded-box border border-border bg-card p-2 pr-2.5 transition-colors",
        isDragging && "border-dashed border-primary bg-primary/5",
        className,
      )}
    >
      <span className={cn("grid size-12 shrink-0 place-items-center overflow-hidden bg-muted", roundedClassName)}>
        {isSending ? (
          <BiLoaderAlt className="animate-spin text-xl" />
        ) : isFailed ? (
          <BiImageAdd className="text-xl text-muted-foreground" />
        ) : (
          <Image className="size-full object-cover" file={file} sizes="48px" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{file.filename}</span>
        {isFailed ? (
          <span className="block text-xs text-destructive">{failedText}</span>
        ) : (
          <span className="block text-xs text-muted-foreground tabular-nums">{formatBytes(file.size, 1)}</span>
        )}
      </span>
      {actions}
    </div>
  ) : (
    <button
      type="button"
      disabled={isLocked}
      aria-busy={isBusy || undefined}
      onClick={(event) => onSelect(event.currentTarget)}
      {...dropProps}
      className={cn(
        "flex w-full items-center gap-3 rounded-box border border-dashed border-border p-2 text-left transition-colors hover:bg-muted/60",
        isDragging && "border-primary bg-primary/5",
        className,
      )}
    >
      <span
        className={cn(
          "grid size-12 shrink-0 place-items-center bg-muted text-xl text-muted-foreground",
          roundedClassName,
          isDragging && "text-primary",
        )}
      >
        {isBusy ? <BiLoaderAlt className="animate-spin" /> : <BiImageAdd />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{l("util.uploadImageClick")}</span>
        {isBusy ? (
          <span className="mt-1.5 block max-w-48">
            <Progress value={isUploading ? (file.progress ?? 0) : 0} max={100} />
          </span>
        ) : (
          <span className="block text-xs break-keep text-muted-foreground">{l("util.uploadImageHint")}</span>
        )}
      </span>
    </button>
  );
};

interface UploadImageTileProps extends UploadImageLookProps {
  canReplace: boolean;
  renderEmpty?: () => ReactNode;
}

export const UploadImageTile = ({
  className,
  file,
  roundedClassName,
  isSending,
  isDragging,
  isLocked,
  failedText,
  dropProps,
  onSelect,
  canReplace,
  renderEmpty,
}: UploadImageTileProps) => {
  const { l } = usePage();
  const isUploading = file?.status === "uploading";
  const hasImage = file?.status === "active";
  const isFailed = file?.status === "failed";
  const isBusy = isUploading || isSending;
  return (
    <button
      type="button"
      disabled={isLocked || (isFailed && !canReplace)}
      aria-label={isFailed ? failedText : l(hasImage ? "util.uploadImageChange" : "util.uploadImageClick")}
      aria-busy={isBusy || undefined}
      onClick={(event) => onSelect(event.currentTarget)}
      {...dropProps}
      className={cn(
        "relative grid size-56 shrink-0 place-items-center overflow-hidden border border-border transition-colors",
        roundedClassName,
        hasImage ? "bg-background" : "border-dashed bg-muted/40 hover:bg-muted",
        isDragging && "border-dashed border-primary bg-primary/5",
        className,
      )}
    >
      {hasImage ? (
        <Image className="size-full object-cover" file={file} />
      ) : renderEmpty ? (
        renderEmpty()
      ) : (
        <EmptyUpload
          isDragging={isDragging}
          type="image"
          isFailed={isFailed}
          desc={isFailed ? failedText : l("util.uploadImageClick")}
          dndDesc={isFailed ? file.filename : l("util.uploadImageDrop")}
        />
      )}
      {isBusy ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/60 px-4 backdrop-blur-sm">
          <BiLoaderAlt className="animate-spin text-lg" />
          <Progress value={isUploading ? (file.progress ?? 0) : 0} max={100} />
        </div>
      ) : null}
    </button>
  );
};
