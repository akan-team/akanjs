import { FileManager, StorageApi } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { createDocumentId, documentQueryHelper, isDocumentId } from "akanjs/document";
import type { LocalFile } from "akanjs/server";
import { serve } from "akanjs/service";

import * as db from "../db";
import { Err } from "../dict";

interface UploadingFile {
  filename: string;
  mimetype: string;
  encoding: string;
  size: number;
  purpose: string;
  group: string;
}

export class PrivFileService extends serve(db.privFile, ({ plug }) => ({
  privStorageApi: plug(StorageApi),
})) {
  override async _postRemove(privFile: db.PrivFile) {
    const { privatePath } = privFile;
    if (privatePath) await this.afterCommit(async () => await this.privStorageApi.deleteDataByPath(privatePath));
    return privFile;
  }

  async addPrivFileFromLocal(
    localFile: LocalFile,
    purpose: string,
    group = "default",
    { alias = localFile.filename }: { alias?: string } = {},
  ): Promise<db.PrivFile> {
    const { size } = await FileManager.getFileStat(localFile);
    const id = createDocumentId();
    const privatePath = PrivFileService.privatePathOf(id, localFile.filename, purpose, group);
    const privFile = await this._createUploading(id, privatePath, alias, { ...localFile, size, purpose, group });
    try {
      await this.privStorageApi.uploadDataFromLocal({
        path: privatePath,
        localPath: localFile.localPath,
        access: "private",
      });
    } catch (error) {
      await this._discardUpload(privFile.id);
      throw error;
    }
    await this.privFileModel.finishUpload(privFile.id, privatePath);
    return privFile.set({ progress: 100, status: "active" });
  }

  async addPrivFileFromStream(
    body: ReadableStream<Uint8Array>,
    file: { filename: string; mimetype: string; encoding: string },
    purpose: string,
    group = "default",
    { alias = file.filename }: { alias?: string } = {},
  ): Promise<db.PrivFile> {
    const id = createDocumentId();
    const privatePath = PrivFileService.privatePathOf(id, file.filename, purpose, group);
    const privFile = await this._createUploading(id, privatePath, alias, { ...file, size: 0, purpose, group });
    const uploaded = await this.privStorageApi
      .uploadDataFromReadableStream({ path: privatePath, body, mimetype: file.mimetype, access: "private" })
      .catch(async (error: unknown) => {
        await this._discardUpload(privFile.id);
        throw error;
      });
    await this.privFileModel.finishUpload(privFile.id, privatePath, { size: uploaded.size });
    return privFile.set({ size: uploaded.size, progress: 100, status: "active" });
  }

  /**
   * A privFile row plus a URL a remote uploader PUTs the object to directly, so the bytes never pass through
   * this server and the uploader holds no storage credential. `finishUploadTarget` activates it once the upload
   * is known to have landed.
   */
  async createUploadTarget(
    file: { filename: string; mimetype: string; encoding: string },
    purpose: string,
    group = "default",
    { alias = file.filename, expiresInSec = 3600 }: { alias?: string; expiresInSec?: number } = {},
  ) {
    const id = createDocumentId();
    const privatePath = PrivFileService.privatePathOf(id, file.filename, purpose, group);
    const uploadUrl = this.privStorageApi.presignUpload(privatePath, expiresInSec);
    if (!uploadUrl) throw new Err("privFile.error.presignUnsupported");
    const privFile = await this._createUploading(id, privatePath, alias, { ...file, size: 0, purpose, group });
    return { privFile, uploadUrl };
  }

  async finishUploadTarget(privFileId: string) {
    const privFile = await this.getPrivFile(privFileId);
    const privatePath = privFile.privatePath;
    if (!privatePath) throw new Err("privFile.error.privateFilePathEmpty");
    const size = await this.privStorageApi.getDataSize(privatePath);
    if (size === null) throw new Err("privFile.error.uploadNotFound");
    await this.privFileModel.finishUpload(privFile.id, privatePath, { size });
    return privFile.set({ size, progress: 100, status: "active" });
  }

  async createDownloadUrl(
    privFileOrId: db.PrivFile | string,
    { expiresInSec = 300, filename }: { expiresInSec?: number; filename?: string } = {},
  ) {
    const privFile = typeof privFileOrId === "string" ? await this.getPrivFile(privFileOrId) : privFileOrId;
    if (!privFile.privatePath) throw new Err("privFile.error.privateFilePathEmpty");
    const url = this.privStorageApi.presignDownload(privFile.privatePath, expiresInSec, {
      filename: filename ?? privFile.filename,
    });
    if (!url) throw new Err("privFile.error.downloadPresignUnsupported");
    return url;
  }

  /** An address to read the file at without signing in, or null where the storage signs none of its own. */
  signReadUrl({ privatePath }: db.PrivFile, expiresInSec: number) {
    return privatePath ? this.privStorageApi.presignDownload(privatePath, expiresInSec) : null;
  }

  async readPrivFile(privFileOrId: db.PrivFile | string) {
    const privFile = typeof privFileOrId === "string" ? await this.getPrivFile(privFileOrId) : privFileOrId;
    return await this.readData(privFile);
  }

  async readData(privFile: db.PrivFile) {
    if (!privFile.privatePath) throw new Err("privFile.error.privateFilePathEmpty");
    return await this.privStorageApi.readData(privFile.privatePath);
  }

  async readText(privFileOrId: db.PrivFile | string) {
    return await new Response(await this.readPrivFile(privFileOrId)).text();
  }

  async readJson<T = unknown>(privFileOrId: db.PrivFile | string) {
    return JSON.parse(await this.readText(privFileOrId)) as T;
  }

  async readArrayBuffer(privFileOrId: db.PrivFile | string) {
    return await new Response(await this.readPrivFile(privFileOrId)).arrayBuffer();
  }

  async saveToLocal(privFileOrId: db.PrivFile | string, localPath: string) {
    const privFile = typeof privFileOrId === "string" ? await this.getPrivFile(privFileOrId) : privFileOrId;
    if (!privFile.privatePath) throw new Err("privFile.error.privateFilePathEmpty");
    return await this.privStorageApi.saveData({ path: privFile.privatePath, localPath });
  }

  async deletePrivFile(privFileOrId: db.PrivFile | string) {
    const privFile = typeof privFileOrId === "string" ? await this.getPrivFile(privFileOrId) : privFileOrId;
    return await this.removePrivFile(privFile.id);
  }

  /**
   * Deletes one private file for good, object and row, a removed row included. Throws while the storage has not deleted
   * the object, with the row still there, so the caller can try again.
   */
  async erasePrivFile(privFileId: string) {
    const privFile = await this.privFileModel.loadStored(privFileId);
    if (!privFile) return;
    if (privFile.privatePath && !(await this._eraseObject(privFile.privatePath)))
      throw new Err("privFile.error.eraseFailed");
    if (!privFile.removedAt) await this.removePrivFile(privFile.id);
    await this.privFileModel.PrivFile.purgeMany({ id: privFile.id });
  }

  /**
   * Deletes for good every private file kept under one purpose and group, object and row, removed rows included.
   * Answers how many are still stored: an upload in flight, an object the storage did not delete, or a file from
   * before rows named their group that may be another group's.
   */
  async eraseGroup(purpose: string, group: string) {
    if (!purpose || !group) throw new Err("privFile.error.groupUnnamed");
    const { own, unsure } = await this._listGroup(purpose, group);
    if (unsure.length)
      this.logger.warn(
        `${unsure.length} private files of ${purpose} name no group and are kept; erase them by id, or write their group`,
      );
    const erased = await Promise.all(
      own.map(async ({ id, status, removedAt, privatePath }) => {
        const isUploading = status === "uploading" && !removedAt;
        return !isUploading && privatePath && (await this._eraseObject(privatePath)) ? id : null;
      }),
    );
    const erasedIds = erased.filter((id) => id !== null);
    if (erasedIds.length) await this.privFileModel.PrivFile.purgeMany({ id: documentQueryHelper.oneOf(erasedIds) });
    return own.length + unsure.length - erasedIds.length;
  }

  //? A folder drops letters of a name, so groups can share one and only the row tells them apart. A row that names none
  //? is the group's where no other name leaves this folder: under a document id.
  private async _listGroup(purpose: string, group: string) {
    const privFiles = await this.privFileModel.listInFolder(PrivFileService.folderOf(purpose, group));
    const unnamed = privFiles.filter((privFile) => !privFile.group);
    const named = privFiles.filter((privFile) => privFile.purpose === purpose && privFile.group === group);
    const isOwnFolder = isDocumentId(group) && PrivFileService.segmentOf(purpose) === purpose;
    return isOwnFolder ? { own: [...named, ...unnamed], unsure: [] } : { own: named, unsure: unnamed };
  }

  async removeStaleUploads() {
    const staleFiles = await this.privFileModel.listStaleUploads(dayjs().subtract(1, "day"));
    for (const privFile of staleFiles) await this._discardUpload(privFile.id);
    return staleFiles.length;
  }

  private async _eraseObject(privatePath: string) {
    if (await this.privStorageApi.deleteDataByPath(privatePath)) return true;
    return (await this.privStorageApi.getDataSize(privatePath)) === null;
  }

  private async _createUploading(
    id: string,
    privatePath: string,
    alias: string,
    { filename, mimetype, encoding, size, purpose, group }: UploadingFile,
  ) {
    return await this.privFileModel.createPrivFile({
      id,
      alias,
      filename,
      mimetype,
      encoding,
      privatePath,
      size,
      purpose: purpose || "default",
      group: group || "default",
      progress: 0,
      status: "uploading",
    });
  }

  //? The row is already soft-removed when `_postRemove` deletes the object, so a failed delete only leaves bytes behind.
  private async _discardUpload(privFileId: string) {
    await this.removePrivFile(privFileId).catch((error: unknown) => {
      this.logger.warn(`Failed to delete the object of privFile ${privFileId} after its upload stopped: ${error}`);
    });
  }

  static segmentOf(name: string | null) {
    return name?.replace(/[^A-Za-z0-9_-]/g, "") || "default";
  }
  static folderOf(purpose: string, group: string | null) {
    return `private/${PrivFileService.segmentOf(purpose)}/${PrivFileService.segmentOf(group)}/`;
  }
  static privatePathOf(id: string, filename: string, purpose: string, group: string | null) {
    const ext = /\.([A-Za-z0-9]{1,10})$/.exec(filename)?.[1];
    return `${PrivFileService.folderOf(purpose, group)}${id}${ext ? `.${ext}` : ""}`;
  }
}
