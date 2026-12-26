// A namespace import: under React Server Components (react-server) react has no hooks, and named
// imports of them would fail when this module is linked (docs/api.md, O2-3).
import * as React from "react";
import { bytesToBase64, invalidArgs, isOneOf } from "../../../packages/core/src/args.ts";
import { DESKTOP_OSES } from "../../../packages/core/src/boot.ts";
import {
  AkanNativeError,
  type CallOptions,
  definePlugin,
  type FileRef,
  platform,
  type Plugin,
} from "../../../packages/core/src/index.ts";
import { markedOptions, restoreMark } from "../../../packages/core/src/restored.ts";
import { useRestoreKey } from "../../../packages/react/src/index.ts";
import { isFileRef } from "../../file-picker/src/common.ts";
import { web } from "./web.ts";

/** "prompt-with-rationale" is Android's: asked and refused once, so the app should explain before asking again. */
export type PermissionState = "granted" | "denied" | "prompt" | "prompt-with-rationale";

/*
 * Every photo arrives as an upright JPEG (akanjs review R9: pages cannot decode HEIC, and crop steps
 * need one format). A photo that already is an upright JPEG within maxWidth × maxHeight is passed on
 * as it is unless `quality` is given; any other one is decoded, turned upright, scaled down to fit
 * (keeping its aspect ratio), put on white where it is transparent, and encoded as JPEG. On the web, a
 * file the browser cannot decode (HEIC outside Safari) is passed on as it is.
 */

export interface TakePhotoOptions {
  /** "camera" (default) captures a new photo, "library" picks an existing one. */
  source?: "camera" | "library";
  direction?: "rear" | "front";
  /** JPEG quality 1-100 when the photo is encoded. Default 90. */
  quality?: number;
  /** Largest width in pixels. Default: none. */
  maxWidth?: number;
  /** Largest height in pixels. Default: none. */
  maxHeight?: number;
  /** Names the call for takeRestored(), e.g. "profile-photo". Default: the photo is lost when Android ends the app. */
  restoreKey?: string;
}

/** A photo served by the host (`/__akan_native/file/<id>`) or, on the web, a blob: URL. Always image/jpeg (see above). */
export interface Photo extends FileRef {
  width?: number;
  height?: number;
}

export interface PickImagesOptions {
  /** Maximum number of images, 1–20. Default 10. */
  limit?: number;
  /** JPEG quality 1-100 when a photo is encoded. Default 90. */
  quality?: number;
  /** Largest width in pixels. Default: none. */
  maxWidth?: number;
  /** Largest height in pixels. Default: none. */
  maxHeight?: number;
  /** Names the call for takeRestored(), e.g. "listing-photos". Default: the photos are lost when Android ends the app. */
  restoreKey?: string;
}

export interface TakeRestoredArgs {
  /** The `restoreKey` of the call. */
  restoreKey: string;
}

export interface RestoredPhotos {
  /** The call the photos answer. Absent when there is nothing to take. */
  method?: "takePhoto" | "pickImages";
  photos: Photo[];
}

export interface CameraApi {
  takePhoto(options?: TakePhotoOptions): Promise<Photo>;
  /** Picks existing images from the library; no permission needed on iOS and Android. */
  pickImages(options?: PickImagesOptions): Promise<{ photos: Photo[] }>;
  /**
   * Saves a photo of this app (the `url` a plugin gave) to the device's photo library, or on a desktop to the user's
   * Pictures folder, named after the app and the time. Browsers: UNSUPPORTED.
   */
  saveToGallery(args: { url: string }): Promise<void>;
  checkPermission(): Promise<{ camera: PermissionState }>;
  requestPermission(): Promise<{ camera: PermissionState }>;
  /**
   * Android ends an app behind the camera on a phone short of memory; the photo then arrives with nobody waiting.
   * Ask on the page that would show it: this answers once, with the photos of the call that had this `restoreKey`,
   * for an hour, and to the person who was signed in then (`__AKAN_NATIVE__.person`). A cancelled call leaves nothing.
   * Only Android keeps an app's dialog when it ends the app: elsewhere UNSUPPORTED, and isSupported() is false.
   */
  takeRestored(args: TakeRestoredArgs): Promise<RestoredPhotos>;
}

const handle = definePlugin<CameraApi>("camera", {
  methods: ["takePhoto", "pickImages", "saveToGallery", "checkPermission", "requestPermission", "takeRestored"],
  web,
});

const keepsResults = () => handle.isSupported("takeRestored");

/** A desktop's photo is a blob: URL as often as a FileRef, and only the page can read one: it sends the bytes. */
async function inlined(url: unknown): Promise<string> {
  if (typeof url !== "string" || !(url.startsWith("blob:") || isFileRef(url)))
    throw invalidArgs("url must be a photo of this app");
  const response = await fetch(url).catch((cause: unknown) => {
    throw new AkanNativeError("NOT_FOUND", `could not read ${url}`, { cause });
  });
  if (!response.ok) throw new AkanNativeError("NOT_FOUND", `could not read ${url} (${response.status})`);
  const photo = await response.blob();
  if (!photo.type.startsWith("image/")) throw invalidArgs(`url is no photo (${photo.type || "no type"})`);
  return `data:${photo.type.split(";")[0]};base64,${bytesToBase64(new Uint8Array(await photo.arrayBuffer()))}`;
}

export const camera: Plugin<CameraApi> = Object.freeze({
  ...handle,
  takePhoto: (options?: TakePhotoOptions, call?: CallOptions): Promise<Photo> =>
    handle.takePhoto(markedOptions(options, keepsResults()), call ?? {}),
  pickImages: (options?: PickImagesOptions, call?: CallOptions): Promise<{ photos: Photo[] }> =>
    handle.pickImages(markedOptions(options, keepsResults()), call ?? {}),
  saveToGallery: async (args: { url: string }, call?: CallOptions): Promise<void> => {
    const toFolder = isOneOf(DESKTOP_OSES, platform) && handle.implementation("saveToGallery") === "native";
    return handle.saveToGallery(toFolder ? { url: await inlined(args?.url) } : args, call ?? {});
  },
  takeRestored: ({ restoreKey }: TakeRestoredArgs, call?: CallOptions): Promise<RestoredPhotos> =>
    handle.takeRestored({ restoreKey: restoreMark(restoreKey) }, call ?? {}),
});

export interface UseCamera {
  supported: boolean;
  photo: Photo | null;
  pending: boolean;
  /** Last failure. A cancelled capture is not an error and leaves this null. */
  error: AkanNativeError | null;
  takePhoto(options?: TakePhotoOptions): Promise<Photo | null>;
}

/**
 * On Android, `photo` is also the one a call took before the system ended the app. It goes to the hook with the same
 * `restoreKey`; without one it is dropped (useRestoreKey).
 */
export function useCamera({ restoreKey }: { restoreKey?: string } = {}): UseCamera {
  const [photo, setPhoto] = React.useState<Photo | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<AkanNativeError | null>(null);
  const callKey = useRestoreKey("camera", restoreKey, (key) => {
    if (!keepsResults()) return;
    camera.takeRestored({ restoreKey: key }).then(
      ({ photos: [restored] }) => restored && setPhoto(restored),
      (e: unknown) => setError(AkanNativeError.from(e)),
    );
  });

  const takePhoto = React.useCallback(
    async (options?: TakePhotoOptions) => {
      setPending(true);
      setError(null);
      try {
        // Called before any await so web implementations keep the click's user activation.
        const key = callKey();
        const result = await camera.takePhoto(key === undefined ? options : { restoreKey: key, ...options });
        setPhoto(result);
        return result;
      } catch (e) {
        const err = AkanNativeError.from(e);
        if (err.code !== "CANCELLED") setError(err);
        return null;
      } finally {
        setPending(false);
      }
    },
    [callKey],
  );

  return { supported: camera.isSupported("takePhoto"), photo, pending, error, takePhoto };
}
