import { msg } from "@libs/shared/client";
import { type NativeFile, type SendFileOptions, sendFileParts } from "@libs/shared/webkit";
import { dayjs } from "akanjs/base";
import { store } from "akanjs/store";

import type * as cnst from "../cnst";
import { fetch, sig } from "../useClient";

export interface SendFileInPartsOptions extends SendFileOptions {
  parentId?: string;
  /** For a file of a native plugin, which carries no name. */
  filename?: string;
  /** The row, still `uploading`, once the system or the page has the file: its id can be stored now. */
  onFile?: (file: cnst.LightFile) => void;
}

export class FileStore extends store(sig.file, () => ({
  // state
})) {
  // action
  async sendFileInParts(
    file: File | NativeFile,
    type: string,
    { parentId, filename, onFile, ...options }: SendFileInPartsOptions = {},
  ) {
    const isFile = file instanceof File;
    const key = await fetch.startFileUpload(
      filename ?? file.name ?? "file",
      isFile ? file.type : file.mime,
      file.size,
      isFile ? dayjs(file.lastModified) : null,
      type,
      parentId ?? null,
    );
    await sendFileParts(file, key, options, () => msg.error("file.notSent"));
    onFile?.(await fetch.lightFile(key.fileId));
  }
}
