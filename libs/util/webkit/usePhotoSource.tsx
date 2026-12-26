"use client";
import { Device } from "akanjs/client";
import { useCamera } from "akanjs/webkit";
import { useEffect } from "react";

import { useImagePick } from "./useImagePick";

type CameraPromptLabels = NonNullable<NonNullable<Parameters<typeof useCamera>[0]>["promptLabels"]>;

const fileFromDataUrl = async (dataUrl: string) => {
  const blob = await (await fetch(dataUrl)).blob();
  const extension = blob.type.split("/")[1] ?? "jpeg";
  return new globalThis.File([blob], `photo-${Date.now()}.${extension}`, { type: blob.type });
};

interface PhotoSourceOptions {
  promptLabels: CameraPromptLabels;
  openPicker: () => void;
  onPhoto: (file: File) => void | Promise<void>;
  onFail: () => void;
  /** `useCamera`'s: names the field, so that a photo Android ended the app for comes back to it, and to no other. */
  restoreKey?: string;
}

export const usePhotoSource = ({ promptLabels, openPicker, onPhoto, onFail, restoreKey }: PhotoSourceOptions) => {
  const { getPhoto, restored } = useCamera({ promptLabels, restoreKey });
  const { pickImage } = useImagePick();
  const keepPhoto = async (photo?: { dataUrl: string }) => {
    if (photo?.dataUrl) await onPhoto(await fileFromDataUrl(photo.dataUrl));
  };
  useEffect(() => {
    void keepPhoto(restored?.photos[0]);
  }, [restored]);
  const selectPhoto = async (anchor: HTMLElement) => {
    const device = await Device.getDevice();
    if (Object.keys(device.info).length === 0 || device.info.platform === "web") {
      openPicker();
      return;
    }
    if (pickImage) {
      const picked = await pickImage(anchor);
      if (picked) await onPhoto(picked);
      return;
    }
    const photo = await getPhoto().catch(() => {
      onFail();
      return undefined;
    });
    await keepPhoto(photo);
  };
  return { selectPhoto };
};
