import { dayjs, getApiPrefix, getServerOrigin } from "akanjs/base";
import { isNativeShell } from "akanjs/client";
import type { PickedFile } from "akanjs/client/native";
import { Logger, sleep } from "akanjs/common";

import type * as cnst from "../lib/cnst";

type UploadKey = Pick<cnst.FileUploadKey, "fileId" | "key" | "partSize" | "expiresAt">;
type Upload = UploadKey & { url: string };

/** What a native plugin answers with for a picked file or a photo. */
export type NativeFile = Pick<PickedFile, "url" | "mime" | "size"> & { name?: string };

export interface SendFileOptions {
  /** `unmetered` waits for Wi-Fi or a cable, in a phone app whose `native.background` names `transfers`. */
  network?: "any" | "unmetered";
  /** What Android 14 and newer show in a notification meanwhile; without it they send ten minutes at a time. */
  title?: string;
}

const copyBytes = 4 * 1024 * 1024;
const firstPauseMs = 1000;
const longestPauseMs = 30_000;
const folder = "akan-uploads";
const leftAfterMs = 24 * 60 * 60 * 1000;

const loadSystem = async () => {
  //? Loaded on first use: a static import puts @akanjs/native/core on every web page whose store merges this lib.
  const [{ transfers }, { filesystem }] = await Promise.all([
    import("akanjs/client/native/transfers"),
    import("akanjs/client/native/filesystem"),
  ]);
  return transfers.isSupported("upload") && filesystem.isSupported("writeFile") ? { transfers, filesystem } : null;
};

type System = NonNullable<Awaited<ReturnType<typeof loadSystem>>>;

const partsUrl = () => `${getServerOrigin()}${getApiPrefix()}/file/addFilePart`;

// The page may be gone before the last byte, so the system gets a file of the app's own to send.
const copyForSystem = async ({ filesystem }: System, file: File | NativeFile, path: string) => {
  const place = { base: "data", path, recursive: true } as const;
  if (!(file instanceof Blob)) return await filesystem.writeFile({ ...place, url: file.url });
  for (let from = 0; from < file.size; from += copyBytes) {
    const url = URL.createObjectURL(file.slice(from, from + copyBytes));
    try {
      await filesystem.writeFile({ ...place, url, append: from > 0 });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
};

// A page that ended in the middle of a copy left a file no transfer sends, as large as the film.
const sweepCopies = async ({ transfers, filesystem }: System) => {
  const [{ entries }, { transfers: sent }] = await Promise.all([
    filesystem.readDir({ base: "data", path: folder }),
    transfers.list(),
  ]);
  const held = new Set(sent.map(({ file }) => file.path));
  const left = entries.filter(({ mtime }) => mtime < Date.now() - leftAfterMs).map(({ name }) => `${folder}/${name}`);
  for (const path of left) if (!held.has(path)) await filesystem.remove({ base: "data", path });
};

const sendFromSystem = async (
  system: System,
  file: File | NativeFile,
  { url, fileId, key, partSize }: Upload,
  options: SendFileOptions,
) => {
  const from = { base: "data", path: `${folder}/${fileId}` } as const;
  await sweepCopies(system).catch(() => undefined);
  try {
    await copyForSystem(system, file, from.path);
    await system.transfers.upload({
      ...options,
      url,
      from,
      form: { field: "part", fields: { fileId, key } },
      parts: { size: partSize, field: "index" },
      forget: true,
    });
  } catch (error) {
    await system.filesystem.remove(from).catch(() => undefined);
    throw error;
  }
};

const sendPart = async (part: Blob, index: number, { url, fileId, key }: Upload) => {
  const form = new FormData();
  form.append("part", part, "part");
  for (const [name, value] of Object.entries({ fileId, key, index })) form.append(name, String(value));
  return await globalThis.fetch(url, { method: "POST", body: form }).then(
    ({ status }) => status,
    () => 0,
  );
};

const sendFromPage = async (file: Blob, upload: Upload): Promise<boolean> => {
  let pause = firstPauseMs;
  for (let index = 0; index * upload.partSize < file.size;) {
    //? Read before it is sent: a file that is gone from the disk fails here and not as a line that is down.
    const part = await file.slice(index * upload.partSize, (index + 1) * upload.partSize).arrayBuffer();
    const status = await sendPart(new Blob([part]), index, upload);
    if (status >= 200 && status < 300) {
      index += 1;
      pause = firstPauseMs;
      continue;
    }
    const isWorthMore = status === 0 || [408, 425, 429].includes(status) || status >= 500;
    if (!isWorthMore || upload.expiresAt.isBefore(dayjs())) {
      Logger.warn(`Sending a file stopped at ${status}`);
      return false;
    }
    await sleep(pause);
    pause = Math.min(pause * 2, longestPauseMs);
  }
  return true;
};

/**
 * Resolves once the system has the file, or, where a page has to do it, once the page has begun. `onNotSent` is for that
 * page; what the system could not send is told by `takeNotSentFiles`, maybe in a later run of the app.
 */
export const sendFileParts = async (
  file: File | NativeFile,
  key: UploadKey,
  options: SendFileOptions = {},
  onNotSent?: () => void,
) => {
  //? Before anything is awaited: neither the key nor the file is for a server the app moves to meanwhile.
  const upload = { ...key, url: partsUrl() };
  const system = isNativeShell() ? await loadSystem() : null;
  if (system) return await sendFromSystem(system, file, upload, options);
  const blob =
    file instanceof Blob ? file : await globalThis.fetch(file.url).then(async (answer) => await answer.blob());
  void sendFromPage(blob, upload)
    .catch((error) => Logger.warn(`Sending a file stopped: ${String(error)}`))
    .then((isSent) => isSent || onNotSent?.());
};

/** How many files the system could not send since the last call: the server refused them, maybe with the app closed. */
export const takeNotSentFiles = async () => {
  const system = isNativeShell() ? await loadSystem() : null;
  if (!system) return 0;
  const { transfers } = await system.transfers.list();
  const notSent = transfers.filter(({ file, state }) => state === "failed" && file.path.startsWith(`${folder}/`));
  for (const { id } of notSent) await system.transfers.cancel({ id });
  return notSent.length;
};
