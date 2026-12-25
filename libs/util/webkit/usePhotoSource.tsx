"use client";
import { Device } from "akanjs/client";
import { useCamera } from "akanjs/webkit";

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
}

export const usePhotoSource = ({ promptLabels, openPicker, onPhoto, onFail }: PhotoSourceOptions) => {
  const { getPhoto } = useCamera({ promptLabels });
  const { pickImage } = useImagePick();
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
    if (photo?.dataUrl) await onPhoto(await fileFromDataUrl(photo.dataUrl));
  };
  return { selectPhoto };
};
