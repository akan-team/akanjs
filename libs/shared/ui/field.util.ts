import { type cnst, fetch } from "@libs/shared/client";
import type { SliceMeta } from "akanjs/fetch";

export const sliceUploadOf = (slice: SliceMeta) => (fileList: FileList | File[], parentId?: string) =>
  fetch.uploadFiles(fileList, slice.refName, parentId);

export const filesOf = (files: File | File[] | FileList) =>
  files instanceof FileList ? [...files] : Array.isArray(files) ? files : [files];

export const uploaderOf =
  <T extends cnst.LightFile>(slice: SliceMeta) =>
  async (files: File | File[] | FileList) =>
    (await sliceUploadOf(slice)(filesOf(files))) as unknown as T[];
