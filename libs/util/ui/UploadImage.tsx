"use client";
import { usePage } from "@libs/util/client";
import { cn, Device } from "akanjs/client";
import type { ProtoLightFile } from "akanjs/constant";
import { BottomSheet, type BottomSheetRef, Image } from "akanjs/ui";
import { useCamera } from "akanjs/webkit";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { BiImageAdd, BiLoaderAlt, BiTrash } from "react-icons/bi";

import { formatBytes } from "../common/formatBytes";
import { useFileDrop } from "../webkit/useFileDrop";
import { CropImage, type CropRef } from "./CropImage";
import { buttonRecipe } from "./Recipe";
import { EmptyUpload, Progress, useSending, warnUploadRejected } from "./UploadParts";

const imageAccept = "image/jpeg, image/png, image/gif, image/webp, image/avif";

const readAsDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const fileFromDataUrl = async (dataUrl: string) => {
  const blob = await (await fetch(dataUrl)).blob();
  const extension = blob.type.split("/")[1] ?? "jpeg";
  return new globalThis.File([blob], `photo-${Date.now()}.${extension}`, { type: blob.type });
};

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
  /** Names the field for a photo Android ended the app for; without it only the one field of a page gets it back. */
  restoreKey?: string;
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
  restoreKey,
}: UploadImageProps) => {
  const { l } = usePage();
  const { getPhoto, restored } = useCamera({ restoreKey: canReplace && !disabled ? restoreKey : null });
  const bottomSheetRef = useRef<BottomSheetRef | null>(null);
  const cropImageRef = useRef<CropRef | null>(null);
  const [image, setImage] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const { isSending, send } = useSending();
  const isUploading = protoFile?.status === "uploading";
  const isMultiple = type === "image" && !!multiple;
  const isLocked = !!disabled || isUploading || isSaving;
  const roundedClassName = styleType === "circle" ? "rounded-full" : "rounded-box";
  const isInline = layout === "inline";
  const hasImage = protoFile?.status === "active";
  const isFailed = protoFile?.status === "failed";
  const hasFile = hasImage || isFailed;
  const isBusy = isUploading || isSending;
  const { isDragging, inputRef, openPicker, onInputChange, dropProps } = useFileDrop({
    accept: imageAccept,
    multiple: isMultiple,
    limit: maxCount,
    disabled: isLocked,
    onFiles: (files) => {
      const first = files.item(0);
      if (!first) return;
      if (type === "crop") void readAsDataUrl(first).then(setImage);
      else void send(() => onSave(isMultiple ? files : first));
    },
    onReject: warnUploadRejected,
  });

  const keepPhoto = async (photo?: { dataUrl: string }) => {
    if (!photo?.dataUrl) return;
    const { dataUrl } = photo;
    if (type === "crop") setImage(dataUrl);
    else await send(async () => await onSave(await fileFromDataUrl(dataUrl)));
  };

  const onSelectImage = async () => {
    if (isLocked) return;
    const device = await Device.getDevice();
    if (Object.keys(device.info).length === 0 || device.info.platform === "web") {
      openPicker();
      return;
    }
    await keepPhoto(await getPhoto());
  };

  useEffect(() => {
    void keepPhoto(restored?.photos[0]);
  }, [restored]);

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
      await send(() => onSave(file));
    } catch (error) {
      setImage(image);
      throw error;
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
        onClick={() => void onSelectImage()}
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

  const inlineRow = hasFile ? (
    <div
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
          <Image className="size-full object-cover" file={protoFile} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{protoFile.filename}</span>
        {isFailed ? (
          <span className="block text-xs text-destructive">{l("util.uploadFailed")}</span>
        ) : (
          <span className="block text-xs text-muted-foreground tabular-nums">{formatBytes(protoFile.size, 1)}</span>
        )}
      </span>
      {changeButton}
      {removeButton}
    </div>
  ) : (
    <button
      type="button"
      disabled={isLocked}
      onClick={() => void onSelectImage()}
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
            <Progress value={isUploading ? (protoFile.progress ?? 0) : 0} max={100} />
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
              aria-label={l(
                isFailed ? "util.uploadFailed" : hasImage ? "util.uploadImageChange" : "util.uploadImageClick",
              )}
              aria-busy={isBusy || undefined}
              onClick={() => void onSelectImage()}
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
                  isFailed={isFailed}
                  desc={l(isFailed ? "util.uploadFailed" : "util.uploadImageClick")}
                  dndDesc={isFailed ? protoFile.filename : l("util.uploadImageDrop")}
                />
              )}
              {isBusy ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/60 px-4 backdrop-blur-sm">
                  <BiLoaderAlt className="animate-spin text-lg" />
                  <Progress value={isUploading ? (protoFile.progress ?? 0) : 0} max={100} />
                </div>
              ) : null}
            </button>
          )}
          {((hasImage && !renderComplete) || isFailed) && !disabled ? (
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
  multiple?: boolean;
  fileList?: ProtoLightFile[];
  disabled?: boolean;
  maxCount?: number;
  styleType: "circle" | "square";
  render?: (file: ProtoLightFile) => ReactNode;
  onSave: (file: File | FileList) => void | Promise<void>;
  onRemove: (file: File | FileList) => void;
  /** As in `UploadImage`, for the tile that adds an image. */
  restoreKey?: string;
}

export const UploadImages = ({
  multiple,
  fileList = [],
  disabled,
  maxCount,
  styleType,
  render,
  onSave,
  onRemove,
  restoreKey,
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
          type="image"
          styleType={styleType}
          protoFile={null}
          multiple={multiple}
          maxCount={remaining}
          restoreKey={restoreKey}
          onSave={onSave}
          onRemove={onRemove}
        />
      ) : null}
    </div>
  );
};
