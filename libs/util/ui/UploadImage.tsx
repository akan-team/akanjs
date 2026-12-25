"use client";
import { usePage } from "@libs/util/client";
import { cn } from "akanjs/client";
import type { ProtoLightFile } from "akanjs/constant";
import { BottomSheet, type BottomSheetRef, Image } from "akanjs/ui";
import { lazy } from "akanjs/webkit";
import { Fragment, type ReactNode, useRef, useState } from "react";
import { BiImageAdd, BiLoaderAlt, BiTrash } from "react-icons/bi";

import { formatBytes } from "../common/formatBytes";
import { useFileDrop } from "../webkit/useFileDrop";
import { usePhotoSource } from "../webkit/usePhotoSource";
import type { CropRef } from "./cropImage.type";
import { buttonRecipe } from "./Recipe";
import { EmptyUpload, Progress, warnPhotoFailed, warnUploadRejected } from "./UploadParts";

const CropImage = lazy(() => import("./CropImage").then(({ CropImage }) => CropImage), { ssr: false });

const imageAccept = "image/jpeg, image/png, image/gif, image/webp, image/avif";

const readAsDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

interface UploadImageProps {
  className?: string;
  wrapperClassName?: string;
  type: "image" | "crop";
  protoFile: ProtoLightFile | null;
  styleType: "circle" | "square";
  /** `inline` sets a small tile beside its buttons and hint, for a logo or an avatar inside a form. */
  layout?: "stack" | "inline";
  /** Off for a gallery item: picking again there adds an image instead of replacing this one. */
  canReplace?: boolean;
  renderEmpty?: () => ReactNode;
  renderComplete?: (file: ProtoLightFile) => ReactNode;
  onSave: (file: File | FileList) => void | Promise<void>;
  onRemove: (file: File | FileList) => void;
  aspectRatio?: number[];
  disabled?: boolean;
  multiple?: boolean;
  maxCount?: number;
}

export const UploadImage = ({
  className,
  wrapperClassName,
  type,
  protoFile,
  styleType,
  layout = "stack",
  canReplace = true,
  renderEmpty,
  renderComplete,
  onSave,
  onRemove,
  aspectRatio,
  disabled,
  multiple,
  maxCount,
}: UploadImageProps) => {
  const { l } = usePage();
  const bottomSheetRef = useRef<BottomSheetRef | null>(null);
  const cropImageRef = useRef<CropRef | null>(null);
  const [image, setImage] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const isUploading = protoFile?.status === "uploading";
  const isMultiple = type === "image" && !!multiple;
  const isLocked = !!disabled || isUploading || isSaving;
  const roundedClassName = styleType === "circle" ? "rounded-full" : "rounded-box";
  const isInline = layout === "inline";
  const hasImage = protoFile?.status === "active";
  const { isDragging, inputRef, openPicker, onInputChange, dropProps } = useFileDrop({
    accept: imageAccept,
    multiple: isMultiple,
    limit: maxCount,
    disabled: isLocked,
    onFiles: (files) => {
      const first = files.item(0);
      if (!first) return;
      if (type === "crop") void readAsDataUrl(first).then(setImage);
      else void onSave(isMultiple ? files : first);
    },
    onReject: warnUploadRejected,
  });
  const { selectPhoto } = usePhotoSource({
    promptLabels: {
      header: l("base.cameraPromptHeader"),
      photo: l("base.cameraPromptPhoto"),
      picture: l("base.cameraPromptPicture"),
      cancel: l("base.cameraPromptCancel"),
    },
    openPicker,
    onPhoto: async (file) => (type === "crop" ? setImage(await readAsDataUrl(file)) : await onSave(file)),
    onFail: warnPhotoFailed,
  });

  const onCancel = () => {
    bottomSheetRef.current?.close();
    setImage(undefined);
  };

  const onSaveCropped = async () => {
    setIsSaving(true);
    try {
      const file = await cropImageRef.current?.getFileStream();
      if (!file) return;
      bottomSheetRef.current?.close();
      setImage(undefined);
      await onSave(file);
    } finally {
      setIsSaving(false);
    }
  };

  const removeImage = () => {
    if (protoFile) onRemove(protoFile as unknown as File);
  };
  const changeButton =
    disabled || !canReplace ? null : (
      <button
        type="button"
        disabled={isLocked}
        className={buttonRecipe({ variant: "ghost", size: "sm" }, "text-muted-foreground hover:text-foreground")}
        onClick={(event) => void selectPhoto(event.currentTarget)}
      >
        {l("util.uploadImageChange")}
      </button>
    );
  const removeButton = disabled ? null : (
    <button
      type="button"
      disabled={isLocked}
      aria-label={l("base.remove")}
      title={l("base.remove")}
      className={buttonRecipe(
        { variant: "ghost", size: "sm", shape: "square" },
        "text-muted-foreground hover:text-destructive",
      )}
      onClick={removeImage}
    >
      <BiTrash />
    </button>
  );
  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept={imageAccept}
      multiple={isMultiple}
      className="hidden"
      onChange={onInputChange}
    />
  );

  const inlineRow = hasImage ? (
    <div
      {...dropProps}
      className={cn(
        "flex w-full items-center gap-3 rounded-box border border-border bg-card p-2 pr-2.5 transition-colors",
        isDragging && "border-dashed border-primary bg-primary/5",
        className,
      )}
    >
      <span className={cn("grid size-12 shrink-0 place-items-center overflow-hidden bg-muted", roundedClassName)}>
        <Image className="size-full object-cover" file={protoFile} sizes="48px" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{protoFile.filename}</span>
        <span className="block text-xs text-muted-foreground tabular-nums">{formatBytes(protoFile.size, 1)}</span>
      </span>
      {changeButton}
      {removeButton}
    </div>
  ) : (
    <button
      type="button"
      disabled={isLocked}
      onClick={(event) => void selectPhoto(event.currentTarget)}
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
        {isUploading ? <BiLoaderAlt className="animate-spin" /> : <BiImageAdd />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{l("util.uploadImageClick")}</span>
        {isUploading ? (
          <span className="mt-1.5 block max-w-48">
            <Progress value={protoFile.progress ?? 0} max={100} />
          </span>
        ) : (
          <span className="block text-xs break-keep text-muted-foreground">{l("util.uploadImageHint")}</span>
        )}
      </span>
    </button>
  );

  return (
    <>
      {isInline ? (
        <div className={cn("w-full", wrapperClassName)}>
          {fileInput}
          {inlineRow}
        </div>
      ) : (
        <div className={cn("flex flex-col items-start gap-2", wrapperClassName)}>
          {fileInput}
          {hasImage && renderComplete ? (
            renderComplete(protoFile)
          ) : (
            <button
              type="button"
              disabled={isLocked}
              aria-label={l(hasImage ? "util.uploadImageChange" : "util.uploadImageClick")}
              onClick={(event) => void selectPhoto(event.currentTarget)}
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
                <Image className="size-full object-cover" file={protoFile} />
              ) : renderEmpty ? (
                renderEmpty()
              ) : (
                <EmptyUpload
                  isDragging={isDragging}
                  type="image"
                  desc={l("util.uploadImageClick")}
                  dndDesc={l("util.uploadImageDrop")}
                />
              )}
              {isUploading ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/60 px-4 backdrop-blur-sm">
                  <BiLoaderAlt className="animate-spin text-lg" />
                  <Progress value={protoFile.progress ?? 0} max={100} />
                </div>
              ) : null}
            </button>
          )}
          {hasImage && !renderComplete && !disabled ? (
            <div className="flex items-center gap-0.5">
              {changeButton}
              {removeButton}
            </div>
          ) : null}
        </div>
      )}
      {type === "crop" ? (
        <BottomSheet type="full" ref={bottomSheetRef} onCancel={() => setImage(undefined)} open={!!image}>
          <CropImage aspectRatio={aspectRatio} ref={cropImageRef} src={image ?? ""} />
          <div className="flex w-full items-center justify-center gap-2">
            <button type="button" className={buttonRecipe({ variant: "default" }, "w-full")} onClick={onCancel}>
              {l("base.cancel")}
            </button>
            <button
              type="button"
              disabled={isSaving}
              className={buttonRecipe({ variant: "primary" }, "w-full")}
              onClick={() => void onSaveCropped()}
            >
              {isSaving ? <BiLoaderAlt className="animate-spin" /> : l("base.save")}
            </button>
          </div>
        </BottomSheet>
      ) : null}
    </>
  );
};

interface UploadImagesProps {
  uploadClassName?: string;
  multiple?: boolean;
  fileList?: ProtoLightFile[];
  disabled?: boolean;
  maxCount?: number;
  styleType: "circle" | "square";
  render?: (file: ProtoLightFile) => ReactNode;
  onSave: (file: File | FileList) => void | Promise<void>;
  onRemove: (file: File | FileList) => void;
}

export const UploadImages = ({
  uploadClassName,
  multiple,
  fileList = [],
  disabled,
  maxCount,
  styleType,
  render,
  onSave,
  onRemove,
}: UploadImagesProps) => {
  const remaining = maxCount === undefined ? undefined : Math.max(0, maxCount - fileList.length);
  return (
    <div className="flex flex-wrap gap-2">
      {fileList.map((file) =>
        render ? (
          <Fragment key={file.id}>{render(file)}</Fragment>
        ) : (
          <UploadImage
            key={file.id}
            className={uploadClassName}
            type="image"
            styleType={styleType}
            canReplace={false}
            protoFile={file}
            disabled={disabled}
            onSave={onSave}
            onRemove={onRemove}
          />
        ),
      )}
      {!disabled && remaining !== 0 ? (
        <UploadImage
          className={uploadClassName}
          type="image"
          styleType={styleType}
          protoFile={null}
          multiple={multiple}
          maxCount={remaining}
          onSave={onSave}
          onRemove={onRemove}
        />
      ) : null}
    </div>
  );
};
