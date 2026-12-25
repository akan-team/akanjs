"use client";
import { usePage } from "@libs/util/client";
import { cn, Device } from "akanjs/client";
import type { ProtoLightFile } from "akanjs/constant";
import { BottomSheet, type BottomSheetRef } from "akanjs/ui";
import { useCamera } from "akanjs/webkit";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { BiLoaderAlt, BiTrash } from "react-icons/bi";

import { useFileDrop } from "../webkit/useFileDrop";
import { CropImage, type CropRef } from "./CropImage";
import { buttonRecipe } from "./Recipe";
import { UploadImageRow, UploadImageTile } from "./UploadImageLook";
import { useSending, warnUploadRejected } from "./UploadParts";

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
  /** `useCamera`'s: names the field, so that a photo Android ended the app for comes back to it, and to no other. */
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
  const { getPhoto, restored } = useCamera({ restoreKey: canReplace && !disabled ? restoreKey : undefined });
  const bottomSheetRef = useRef<BottomSheetRef | null>(null);
  const cropImageRef = useRef<CropRef | null>(null);
  const [image, setImage] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const { isSending, send } = useSending();
  const isUploading = protoFile?.status === "uploading";
  const isMultiple = type === "image" && !!multiple;
  const isLocked = !!disabled || isUploading || isSaving;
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

  const look = {
    className,
    file: protoFile,
    roundedClassName: styleType === "circle" ? "rounded-full" : "rounded-box",
    isSending,
    isDragging,
    isLocked,
    failedText: l(canReplace ? "util.uploadFailed" : "util.uploadStatusFailed"),
    dropProps,
    onSelect: () => void onSelectImage(),
  };
  const actions = (
    <>
      {changeButton}
      {removeButton}
    </>
  );

  return (
    <>
      {layout === "inline" ? (
        <div className={cn("w-full", wrapperClassName)}>
          {fileInput}
          <UploadImageRow {...look} actions={actions} />
        </div>
      ) : (
        <div className={cn("flex flex-col items-start gap-2", wrapperClassName)}>
          {fileInput}
          {hasImage && renderComplete ? (
            renderComplete(protoFile)
          ) : (
            <UploadImageTile {...look} canReplace={canReplace} renderEmpty={renderEmpty} />
          )}
          {((hasImage && !renderComplete) || protoFile?.status === "failed") && !disabled ? (
            <div className="flex items-center gap-0.5">{actions}</div>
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
