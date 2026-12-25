"use client";
import { Binary } from "akanjs/base";
import { isNativeApp, Translator } from "akanjs/client";
import type { Photo } from "akanjs/client/native";
import { useEffect, useRef, useState } from "react";
import { usePathCtx } from "../client/csrTypes";
import { pageLocale } from "../client/makePageProto";

type PermissionState = "granted" | "denied" | "prompt" | "prompt-with-rationale";

/** The four strings the camera-or-library sheet shows. Omitted ones come from the `base` dictionary. */
export interface CameraPromptLabels {
  header?: string;
  photo?: string;
  picture?: string;
  cancel?: string;
}

// The OS draws the sheet from these strings, so they are translated here: there is no render to call `l()` in.
const promptLabel = (key: string, override?: string) => override ?? Translator.translateByLocale(pageLocale(), key);

//? Each imported dynamically: a static import puts @akanjs/native/core on every web page that renders this hook.
const loadCamera = () => import("akanjs/client/native/camera");
const loadCore = () => import("./nativeCore");
const openSettings = async () => await (await import("akanjs/client/native/opener")).opener.openSettings();
type NativeCore = Awaited<ReturnType<typeof loadCore>>;
const loadForPhotos = async () => {
  const [{ camera }, core] = await Promise.all([loadCamera(), loadCore()]);
  return { camera, core };
};

//? App Review 5.1.1(iv) rejects opening Settings after "Don't Allow", so only a camera denied before the tap links there.
const offerSettings = async () => {
  const { dialog } = await import("akanjs/client/native/dialog");
  const { value } = await dialog.confirm({
    title: promptLabel("base.cameraDeniedTitle"),
    message: promptLabel("base.cameraDeniedMessage"),
    okButtonTitle: promptLabel("base.cameraDeniedSettings"),
    cancelButtonTitle: promptLabel("base.cameraDeniedLater"),
  });
  if (value) await openSettings();
};

//* The runtime serves a photo from memory until it is released, so it is read once and let go.
const toDataUrl = async ({ fileBlob, releaseFile }: NativeCore, photo: Photo) => {
  try {
    const bytes = new Uint8Array(await (await fileBlob(photo)).arrayBuffer());
    return { dataUrl: `data:${photo.mime};base64,${Binary.toBase64(bytes)}` };
  } finally {
    void releaseFile(photo).catch(() => undefined);
  }
};

export interface UseCameraOptions {
  promptLabels?: CameraPromptLabels;
  /**
   * Names this camera's calls, so that a photo Android ended the app for finds its way back (`restored`), whichever page
   * asks: put the id of what is edited in it (`cover:${id}`). Without one a photo comes back only to the page the app
   * opens at again, when it has one camera. `null` keeps nothing.
   */
  restoreKey?: string | null;
}

/** What a call answered after Android had ended the app behind the camera or the photo picker. */
export interface RestoredCall {
  call: "getPhoto" | "pickImage";
  photos: { dataUrl: string }[];
}

//? Mounted cameras without a name of their own, by the page each is on: a photo of two on one page fits neither.
const unnamedCameras = new Map<object, string>();

/** Photos arrive as upright JPEG data URLs. A denial resolves `undefined`; a camera denied earlier offers Settings. */
export const useCamera = ({ promptLabels = {}, restoreKey }: UseCameraOptions = {}) => {
  const [permissions, setPermissions] = useState<{ camera: PermissionState }>({ camera: "prompt" });
  const [restored, setRestored] = useState<RestoredCall | null>(null);
  const href = usePathCtx().location?.href;
  const self = useRef({}).current;

  const keyOfCall = () => {
    if (restoreKey !== undefined) return restoreKey ? { restoreKey } : {};
    const isOnlyOne = [...unnamedCameras.values()].filter((page) => page === href).length === 1;
    return href && isOnlyOne ? { restoreKey: href } : {};
  };

  const takeRestored = async () => {
    //? A camera that mounts after a touch may be another form of the same page, so it gets nothing it did not name.
    const key = restoreKey ?? (navigator.userActivation?.hasBeenActive ? undefined : href);
    if (!key) return;
    const { camera } = await loadCamera();
    if (!camera.isSupported("takeRestored")) return;
    const { method, photos } = await camera.takeRestored({ restoreKey: key });
    if (!method) return;
    const core = await loadCore();
    const call = method === "takePhoto" ? "getPhoto" : "pickImage";
    setRestored({ call, photos: await Promise.all(photos.map((photo) => toDataUrl(core, photo))) });
  };

  const recordDenial = ({ AkanNativeError }: NativeCore, error: unknown) => {
    const code = AkanNativeError.from(error).code;
    if (code === "CANCELLED") return false;
    if (code !== "PERMISSION_DENIED") throw error;
    setPermissions({ camera: "denied" });
    return true;
  };

  const checkPermission = async () => {
    if (!isNativeApp()) return permissions.camera;
    const { camera } = await loadCamera();
    const { camera: state } = await camera.requestPermission();
    setPermissions({ camera: state });
    return state;
  };

  const chooseSource = async (): Promise<"camera" | "library" | null> => {
    const { dialog } = await import("akanjs/client/native/dialog");
    const { index } = await dialog.actionSheet({
      title: promptLabel("base.cameraPromptHeader", promptLabels.header),
      options: [
        { title: promptLabel("base.cameraPromptPhoto", promptLabels.photo) },
        { title: promptLabel("base.cameraPromptPicture", promptLabels.picture) },
        { title: promptLabel("base.cameraPromptCancel", promptLabels.cancel), style: "cancel" },
      ],
    });
    return index === 0 ? "library" : index === 1 ? "camera" : null;
  };

  const getPhoto = async (src: "prompt" | "camera" | "photos" = "prompt") => {
    const source = !isNativeApp() || src === "photos" ? "library" : src === "camera" ? "camera" : await chooseSource();
    if (!source) return;
    const { camera, core } = await loadForPhotos();
    const deniedBefore = source === "camera" && (await camera.checkPermission()).camera === "denied";
    try {
      return await toDataUrl(core, await camera.takePhoto({ source, ...keyOfCall() }));
    } catch (error) {
      if (recordDenial(core, error) && deniedBefore) await offerSettings();
    }
  };

  const pickImage = async ({ limit }: { limit?: number } = {}) => {
    const { camera, core } = await loadForPhotos();
    try {
      const { photos } = await camera.pickImages({ ...(limit ? { limit } : {}), ...keyOfCall() });
      return await Promise.all(photos.map((photo) => toDataUrl(core, photo)));
    } catch (error) {
      recordDenial(core, error);
    }
  };

  useEffect(() => {
    if (!isNativeApp()) return;
    void loadCamera()
      .then(({ camera }) => camera.checkPermission())
      .then(({ camera: state }) => setPermissions({ camera: state }))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!isNativeApp() || restoreKey === null) return;
    if (restoreKey === undefined && href) unnamedCameras.set(self, href);
    void takeRestored().catch(() => undefined);
    return () => {
      unnamedCameras.delete(self);
    };
  }, [restoreKey]);
  return { permissions, restored, getPhoto, pickImage, checkPermission };
};
