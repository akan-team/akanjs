import type { Self } from "@libs/shared/common";
import {
  type AddFileFromUriOptions,
  type AuthTokenMeta,
  FileHolders,
  type ResolvedOAuthOptions,
  RevokedSessions,
  type SaveImageFromUriOptions,
} from "@libs/shared/srvkit";
import {
  createOpaqueToken,
  FileManager,
  getImageAbstract,
  getImageSize,
  hashToken,
  IpfsApi,
  StorageApi,
  UntrustedFetch,
  withoutPhotoPlace,
} from "@libs/util/srvkit";
import { type Dayjs, dayjs, getApiPrefix } from "akanjs/base";
import { KeyedQueue, StoredFileUrl } from "akanjs/common";
import { createDocumentId } from "akanjs/document";
import type { Account } from "akanjs/fetch";
import type { LocalFile } from "akanjs/server";
import { DatabaseAdaptorRole, serve } from "akanjs/service";

import * as cnst from "../cnst";
import * as db from "../db";
import { Err } from "../dict";
import type * as option from "../option";

export class FileService extends serve(db.file, ({ plug, use, memory }) => ({
  storageApi: plug(StorageApi),
  ipfsApi: plug(IpfsApi),
  database: plug(DatabaseAdaptorRole),
  oauthOption: use<ResolvedOAuthOptions>(),
  uploadPolicy: use<option.UploadPolicy>(),
  uploadTicketDirs: memory(Map, { of: String }),
  uploadTicketUploaders: memory(Map, { of: String }),
})) {
  private static readonly uriDownloadDir = "./data/uriDownload";
  private static readonly uploadTicketSeconds = 10 * 60;
  //? Not under "private/": an app may have no private bucket. A part lies there as it came, with the place a picture was
  //? taken, so its name comes from the hidden key and never from the file's public address.
  private static readonly partsDir = "fileParts";
  private static readonly partSize = 8 * 1024 * 1024;
  //? A phone's `transfers` plugin sends no more parts of one file.
  private static readonly maxParts = 1000;
  //? More than one account may open in the five minutes between two runs (`startFileUpload`), so none outruns the cleaning.
  private static readonly stalePerRun = 500;
  private static readonly joinTries = 5;
  //? A picture is cleaned whole in memory, so a process joins one after another; films only pass through, three at a time.
  private static readonly joins = new KeyedQueue();
  private static readonly joining = new Set<string>();
  private static readonly filmJoins = 3;
  private static readonly progressIntervalMs = 1000;
  private static readonly servedTypePattern = /^(?:(?:image|video|audio)\/[a-z0-9][a-z0-9.+-]*|application\/pdf)$/;
  static readonly maxUploadBytes = 100 * 1024 * 1024;

  override async _postRemove(file: db.File) {
    await this.afterCommit(async () => {
      await this.storageApi.deleteData(file.url);
      if (file.parts && file.status === "uploading") await this._deleteParts(file);
    });
    return file;
  }
  /** Those of the files a live record names in a `File` field, whichever its model, each with that field: `banner.image`. */
  async fieldsNaming(fileIds: string[]) {
    return await new FileHolders(this.database).fieldsNaming(fileIds);
  }
  async failStaleUploads() {
    const failed = await this.fileModel.failStaleUploads(dayjs().subtract(15, "minute"));
    for (const file of await this.fileModel.listDroppedJoins(dayjs(), FileService.stalePerRun)) this._join(file);
    for (const file of await this.fileModel.listLapsedParts(dayjs(), FileService.stalePerRun))
      await this._giveUpUnsent(file);
    return failed;
  }
  //? A part that arrives while its file is removed, or one storage would not delete, belongs to no row any more.
  async sweepFileParts() {
    const longDone = dayjs().subtract(9, "day");
    for (const { path, lastModified } of await this.storageApi.listObjects(`${FileService.partsDir}/`))
      if (longDone.isAfter(lastModified)) await this.storageApi.deleteDataByPath(path);
  }

  async addFiles(
    fileStreams: File[],
    fileMetas: db.FileMeta[],
    purpose: string,
    group = "default",
    uploader?: string,
  ): Promise<db.File[]> {
    if (fileStreams.length !== fileMetas.length) throw new Err("file.error.fileStreamsAndMetasMismatch");
    const sent = await Promise.all(
      fileStreams.map(async (fileStream) => await (fileStream as unknown as Promise<File>)),
    );
    const oversized = sent.find(({ size }) => size > FileService.maxUploadBytes);
    if (oversized)
      throw new Err(
        "file.error.fileTooLarge",
        { filename: oversized.name, maxSize: FileService.maxUploadBytes / 1024 / 1024 },
        { statusCode: 413 },
      );
    const uploads = this.uploadPolicy.keepPhotoPlace ? sent : await FileService.withoutPlaces(sent);
    return await this.transaction(async () => {
      const files = await this.createFileMany(
        uploads.map((upload, idx) => ({
          ...FileService.uploadInputOf(upload, fileMetas[idx] as db.FileMeta),
          uploader,
        })),
      );
      //? Each stream runs past the response, so none starts before every row of the batch is committed.
      await this.afterCommit(() => {
        files.forEach((file, idx) => {
          this._streamUpload(file, uploads[idx] as File, purpose, group);
        });
      });
      return files;
    });
  }
  //? One after another, so an upload of many photos holds one spare copy at a time.
  private static async withoutPlaces(uploads: File[]) {
    const cleaned: File[] = [];
    for (const upload of uploads) cleaned.push(await withoutPhotoPlace(upload));
    return cleaned;
  }
  // Only the two fields the upload client sends are read, so a client-sent `fileId` never names the row it writes.
  metasOf(metas: string): db.FileMeta[] {
    const parsed = FileService.parsedOf(metas);
    if (!Array.isArray(parsed)) throw new Err("file.error.fileStreamsAndMetasMismatch");
    return parsed.map((meta: Partial<Record<"lastModifiedAt" | "size", string | number>> | null) => {
      const [lastModifiedAt, size] = [dayjs(meta?.lastModifiedAt), Number(meta?.size)];
      return {
        lastModifiedAt: lastModifiedAt.isValid() ? lastModifiedAt : dayjs(),
        size: Number.isFinite(size) ? Math.max(0, Math.floor(size)) : 0,
      };
    });
  }
  private static parsedOf(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  async requestFileUpload(purpose: string, group = "default", uploader?: string) {
    const ticket = createOpaqueToken();
    const expiresAt = dayjs().add(FileService.uploadTicketSeconds, "second");
    const dir = `${FileService.segmentOf(purpose)}/${FileService.segmentOf(group)}`;
    await this.uploadTicketDirs.set(hashToken(ticket), dir, { expireAt: expiresAt });
    if (uploader) await this.uploadTicketUploaders.set(hashToken(ticket), uploader, { expireAt: expiresAt });
    const uploadUrl = `${this.oauthOption.issuer}${getApiPrefix()}/file/addFilesByTicket`;
    return new cnst.FileUploadTicket().set({ ticket, uploadUrl, expiresAt });
  }
  async addFilesByTicket(fileStreams: File[], ticket: string): Promise<db.File[]> {
    const dir = await this.uploadTicketDirs.getDel(hashToken(ticket));
    if (!dir) throw new Err("file.error.invalidUploadTicket", undefined, { statusCode: 401 });
    const uploader = (await this.uploadTicketUploaders.getDel(hashToken(ticket))) ?? undefined;
    const [purpose = "default", group = "default"] = dir.split("/");
    const lastModifiedAt = dayjs();
    const fileMetas = fileStreams.map(() => ({ lastModifiedAt, size: 0 }));
    return await this.addFiles(fileStreams, fileMetas, purpose, group, uploader);
  }
  async startFileUpload(
    upload: Pick<db.File, "filename" | "mimetype" | "size"> & { lastModifiedAt: Dayjs | null },
    purpose: string,
    group = "default",
    account?: Account<{ self?: Self } & AuthTokenMeta>,
  ) {
    const mimetype = FileService.contentTypeOf(upload.mimetype);
    //? A picture is cleaned of the place it was taken in memory, so it keeps the limit of a whole upload.
    const maxBytes = mimetype.startsWith("image/") ? FileService.maxUploadBytes : this.uploadPolicy.maxFileBytes;
    if (upload.size < 1) throw new Err("file.error.fileEmpty", { filename: upload.filename }, { statusCode: 400 });
    if (upload.size > maxBytes)
      throw new Err(
        "file.error.fileTooLarge",
        { filename: upload.filename, maxSize: Math.floor(maxBytes / 1024 / 1024) },
        { statusCode: 413 },
      );
    const key = createOpaqueToken();
    const expiresAt = dayjs().add(this.uploadPolicy.keyHours, "hour");
    const id = createDocumentId();
    const partSize = Math.max(FileService.partSize, Math.ceil(upload.size / FileService.maxParts));
    await this._createFileWithId(id, {
      progress: 0,
      url: "",
      imageSize: [0, 0],
      filename: upload.filename,
      mimetype,
      encoding: "7bit",
      lastModifiedAt: upload.lastModifiedAt ?? dayjs(),
      size: upload.size,
      uploader: account?.self?.id,
      partsUntil: expiresAt,
      parts: {
        keyHash: hashToken(key),
        sessionId: account?.selfSid ?? account?.meSid ?? account?.sid,
        partSize,
        //? A disk refuses a folder name past 255 bytes, which would show only once the whole file is here.
        path: FileService.pathOf(
          { id, filename: upload.filename, mimetype },
          purpose.slice(0, 100),
          group.slice(0, 100),
        ),
        tries: 0,
      },
    });
    return new cnst.FileUploadKey().set({ fileId: id, key, partSize, expiresAt });
  }
  async addFilePart(part: File, fileId: string, key: string, index: number): Promise<db.File> {
    const file = await this.fileModel.loadFile(fileId);
    const { parts, partsUntil } = file ?? {};
    if (!file || !parts || parts.keyHash !== hashToken(key) || !partsUntil?.isAfter(dayjs()))
      throw new Err("file.error.invalidUploadKey", undefined, { statusCode: 401 });
    //? A sender deletes its copy after an answer that all went well, so a file given up here must not get one.
    if (file.status === "failed") throw new Err("file.error.invalidUploadKey", undefined, { statusCode: 401 });
    //? A part whose answer was lost comes again, also the last one.
    if (file.status === "active" || file.joiningUntil) return file;
    if (await RevokedSessions.has(parts.sessionId)) {
      await this._giveUpUnsent(file);
      throw new Err("file.error.invalidUploadKey", undefined, { statusCode: 401 });
    }
    if (part.size !== FileService.partSizesOf(file)[index])
      throw new Err("file.error.filePartMismatch", undefined, { statusCode: 400 });
    await this.storageApi.uploadDataFromReadableStream({
      path: `${FileService.partsPrefixOf(file)}${index}`,
      body: part.stream(),
      mimetype: "application/octet-stream",
    });
    const stored = await this.storageApi.listObjects(FileService.partsPrefixOf(file));
    const loaded = stored.reduce((sum, { size }) => sum + size, 0);
    const isWhole = loaded >= file.size;
    const isTaken = isWhole
      ? await this.fileModel.readyToJoin(file.id)
      : await this.fileModel.progressUpload(file.id, loaded, file.size);
    if (isTaken && isWhole) this._join(file);
    if (isTaken) return file;
    //? While this part was on its way, its twin completed the file, or the file was given up or removed.
    const status = (await this.fileModel.loadFile(file.id))?.status;
    if (status === "uploading") return file;
    await this._deleteParts(file);
    if (status !== "active") throw new Err("file.error.invalidUploadKey", undefined, { statusCode: 401 });
    return file;
  }
  async isUploadedBy(fileIds: string[], uploader: string) {
    const ids = [...new Set(fileIds)];
    if (!ids.length) return true;
    return (await this.fileModel.countUploadedBy(ids, uploader)) === ids.length;
  }
  //? Hands files uploaded before `uploader` was recorded to the person whose rows name them.
  async claimFiles(fileIds: string[], uploader: string) {
    await this.fileModel.claimUnowned([...new Set(fileIds)], uploader);
  }
  async listIdsOfOthers(fileIds: string[], uploader: string) {
    return await this.fileModel.listIdsOfOthers([...new Set(fileIds)], uploader);
  }
  async listUnownedIds(fileIds: string[]) {
    return await this.fileModel.listUnownedIds([...new Set(fileIds)]);
  }
  /**
   * Deletes for good every file one person uploaded, object and row, except `keptIds`. Answers how many are still
   * stored: an upload in flight, or an object the storage did not delete; calling it again finishes those.
   */
  async eraseUploadsOf(uploader: string, keptIds: string[] = []) {
    const kept = new Set(keptIds);
    const uploads = await this.fileModel.listUploadsOf(uploader);
    return await this.eraseFiles(
      uploader,
      uploads.filter((file) => !kept.has(file.id)),
    );
  }
  /** The same for the named files alone, passing over any that somebody else uploaded. */
  async eraseSomeUploadsOf(uploader: string, fileIds: string[]) {
    const named = new Set(fileIds);
    const uploads = await this.fileModel.listUploadsOf(uploader);
    return await this.eraseFiles(
      uploader,
      uploads.filter((file) => named.has(file.id)),
    );
  }
  private async eraseFiles(uploader: string, files: db.File[]) {
    const outside = files.filter((file) => !!file.url && !this.isInStorage(file.url));
    if (outside.length) {
      this.logger.warn(`${outside.length} files of ${uploader} are on another storage; delete their objects by hand`);
      await this.fileModel.disownRemoved(outside.map((file) => file.id));
    }
    const outsideIds = new Set(outside.map((file) => file.id));
    const erased = await Promise.all(
      files.map(async (file) =>
        !outsideIds.has(file.id) && file.status !== "uploading" && (await this.eraseObject(file.url)) ? file.id : null,
      ),
    );
    const erasedIds = erased.filter((id) => id !== null);
    if (erasedIds.length) await this.purgeByIds(erasedIds);
    return files.length - outside.length - erasedIds.length;
  }
  private isInStorage(url: string) {
    return FileService.addressOf(url).startsWith(`${this.storageApi.urlPrefix}/`);
  }
  //? A local store refuses to delete what is already gone, so a retried erasure asks whether the object still exists.
  private async eraseObject(url: string) {
    if (!url || (await this.storageApi.deleteData(url))) return true;
    const path = await this.storedPathOf(url);
    return path !== null && (await this.storageApi.getDataSize(path)) === null;
  }
  //? A bucket's address holds the app's root, which its storage puts before every path itself, and is escaped. Addresses
  //? were not escaped before, and rows keep them: one that names a stored object as it stands is one of those.
  private async storedPathOf(url: string) {
    const address = FileService.addressOf(url);
    const prefix = `${this.storageApi.urlPrefix}/`;
    if (!address.startsWith(prefix)) return null;
    const key = address.slice(prefix.length);
    if (!URL.canParse(prefix)) return key;
    const root = `${this.storageApi.root}/`;
    if (!key.startsWith(root)) return null;
    const written = key.slice(root.length);
    const path = FileService.unescaped(written);
    return path === written || (await this.storageApi.getDataSize(written)) === null ? path : written;
  }
  private static unescaped(written: string) {
    try {
      return decodeURIComponent(written);
    } catch {
      return written;
    }
  }
  async addFileFromUri(
    uri: string,
    purpose: string,
    group: string,
    {
      header,
      rename,
      fileId,
      force = false,
      onProgress,
      signal,
      stallTimeout,
      redirect,
      throwOnError = false,
      cleanupLocalFile = false,
    }: AddFileFromUriOptions = {},
  ): Promise<db.File | null> {
    try {
      const requestedFile = fileId ? await this.loadFile(fileId) : null;
      // A copy whose earlier download died midway has no url; handing it back would make it permanent.
      if (requestedFile?.status === "active" && requestedFile.url && !force) return requestedFile;
      const isDataUri = uri.startsWith("data:");
      const file = isDataUri ? null : await this.fileModel.findByOrigin(uri);
      if (file && !force && (!fileId || file.id === fileId)) return file;
      const localFile = await this.saveImageFromUri(uri, {
        header,
        rename,
        onProgress,
        signal,
        stallTimeout,
        redirect,
      });
      try {
        return await this.addFileFromLocal(localFile, purpose, group, {
          //? A data URI is the file's own bytes, up to megabytes that every read of the row would carry.
          origin: isDataUri ? undefined : uri,
          fileId,
        });
      } finally {
        if (cleanupLocalFile) await this.removeLocalFile(localFile);
      }
    } catch (err) {
      this.logger.warn(`Failed to add file from URI - ${FileService.failureOf(uri, err)}`);
      // 큰 파일을 받는 호출자는 실패를 조용히 넘기면 안 된다. 파일 없는 문서가 만들어지기 때문이다
      if (throwOnError) throw err;
      return null;
    }
  }
  /** 스토리지로 옮긴 뒤 남은 임시 파일을 지운다. 정리 실패가 원래 작업을 망치지는 않게 한다 */
  async removeLocalFile(localFile: LocalFile) {
    try {
      await FileManager.removeFile(localFile);
    } catch (err) {
      const { code } = err as { code?: unknown };
      this.logger.warn(`Failed to remove a local file - ${typeof code === "string" ? code : "unknown"}`);
    }
  }
  async getJsonFromUri<T = unknown>(uri: string): Promise<T | undefined> {
    try {
      if (uri.includes("data:application/json;base64,"))
        return JSON.parse(Buffer.from(uri.replace("data:application/json;base64,", ""), "base64").toString()) as T;
      return await UntrustedFetch.json<T>(this.ipfsApi.getHttpsUri(uri));
    } catch (err) {
      this.logger.warn(`Failed to get json from URI - ${FileService.failureOf(uri, err)}`);
      return undefined;
    }
  }
  private static addressOf(url: string) {
    return StoredFileUrl.pathOf(url) ?? url;
  }
  async readFileBuffer(file: db.File): Promise<Buffer> {
    const url = FileService.addressOf(file.url);
    if (url.startsWith("http://") || url.startsWith("https://")) {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Err("file.error.fileReadFailed", { filename: file.filename });
      return Buffer.from(await response.arrayBuffer());
    }
    const urlPrefix = `${this.storageApi.urlPrefix}/`;
    if (!url.startsWith(urlPrefix)) throw new Err("file.error.fileReadFailed", { filename: file.filename });
    const stream = await this.storageApi.readReadyData(url.replace(urlPrefix, ""));
    return Buffer.from(await new Response(stream).arrayBuffer());
  }

  async readFileStream(file: db.File): Promise<ReadableStream<Uint8Array>> {
    const path = await this.storedPathOf(file.url);
    if (path !== null) return await this.storageApi.readReadyData(path);
    const url = FileService.addressOf(file.url);
    if (!url.startsWith("http://") && !url.startsWith("https://"))
      throw new Err("file.error.fileReadFailed", { filename: file.filename });
    const response = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) });
    if (!response.ok || !response.body) throw new Err("file.error.fileReadFailed", { filename: file.filename });
    return response.body;
  }

  // The parts of one file become the file in the background: the sender need not wait, nor be there at all.
  private _join({ id, mimetype }: db.File) {
    if (FileService.joining.has(id)) return;
    FileService.joining.add(id);
    const line = mimetype.startsWith("image/") ? "picture" : `film ${Bun.hash.crc32(id) % FileService.filmJoins}`;
    void FileService.joins
      .run(line, async () => await this._takeJoin(id))
      .catch((error) => this.logger.error(`Taking the parts of file ${id} failed: ${String(error)}`))
      .finally(() => FileService.joining.delete(id));
  }
  // Its turn has come, maybe hours after the last part: another instance may have it by now, or it was removed.
  private async _takeJoin(id: string) {
    const file = await this.fileModel.loadFile(id);
    if (!file?.parts) return;
    const tries = file.parts.tries + 1;
    if (!(await this.fileModel.holdJoin(id, { ...file.parts, tries }, FileService.joinHold()))) return;
    const isJoined =
      tries <= FileService.joinTries &&
      (await this._joinHeld(file).catch((error) => {
        this.logger.error(`Joining the parts of file ${id} failed: ${String(error)}`);
        return false;
      }));
    if (isJoined) return;
    if (tries >= FileService.joinTries) await this._giveUpParts(file);
    else await this.fileModel.keepJoin(id, dayjs().add(10 * 2 ** tries, "minute"));
  }
  private async _joinHeld(file: db.File) {
    const prefix = FileService.partsPrefixOf(file);
    const body = FileService.joined(
      FileService.partSizesOf(file).map(
        (_, index) => async () => await this.storageApi.readReadyData(`${prefix}${index}`),
      ),
    );
    const image = file.mimetype.startsWith("image/")
      ? new File([await new Response(body).arrayBuffer()], file.filename, { type: file.mimetype })
      : null;
    const cleaned = image && !this.uploadPolicy.keepPhotoPlace ? await withoutPhotoPlace(image) : image;
    let heldAt = Date.now();
    let isJoined = false;
    await this.storageApi.uploadDataFromStream({
      path: file.parts?.path ?? "",
      body: cleaned?.stream() ?? body,
      mimetype: file.mimetype,
      updateProgress: async () => {
        if (Date.now() - heldAt < 60_000) return;
        heldAt = Date.now();
        await this.fileModel
          .keepJoin(file.id, FileService.joinHold())
          .catch((error) => this.logger.warn(`Holding the join of file ${file.id} failed: ${String(error)}`));
      },
      uploadSuccess: async (url) => {
        const abstract = cleaned ? await getImageAbstract(Buffer.from(await cleaned.arrayBuffer())) : {};
        if (!(await this.fileModel.finishUpload(file.id, url, abstract))) await this.storageApi.deleteData(url);
        isJoined = true;
        await this._deleteParts(file);
      },
    });
    return isJoined;
  }
  private async _giveUpUnsent(file: db.File) {
    if (await this.fileModel.failUnsent(file.id)) await this._deleteParts(file);
  }
  private async _giveUpParts(file: db.File) {
    await this.fileModel.failUpload(file.id);
    await this._deleteParts(file);
  }
  private async _deleteParts(file: db.File) {
    for (const { path } of await this.storageApi.listObjects(FileService.partsPrefixOf(file)))
      await this.storageApi.deleteDataByPath(path);
  }
  private static partsPrefixOf({ parts }: db.File) {
    return `${FileService.partsDir}/${parts?.keyHash}.`;
  }
  private static partSizesOf({ size, parts }: db.File) {
    const partSize = parts?.partSize ?? FileService.partSize;
    return Array.from({ length: Math.ceil(size / partSize) }, (_, index) =>
      Math.min(partSize, size - index * partSize),
    );
  }
  private static joinHold() {
    return dayjs().add(10, "minute");
  }
  private static joined(reads: (() => Promise<ReadableStream<Uint8Array>>)[]) {
    const chunks = (async function* () {
      for (const read of reads) yield* await read();
    })();
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel: async () => void (await chunks.return(undefined)),
    });
  }
  private _streamUpload(file: db.File, upload: File, purpose: string, group: string | null) {
    const path = FileService.pathOf({ id: file.id, filename: upload.name, mimetype: file.mimetype }, purpose, group);
    let reportedAt = Date.now();
    void this.storageApi.uploadDataFromStream({
      path: path,
      body: upload.stream(),
      mimetype: file.mimetype,
      updateProgress: async (progress) => {
        if (Date.now() - reportedAt < FileService.progressIntervalMs) return;
        reportedAt = Date.now();
        await this.fileModel
          .progressUpload(file.id, progress.loaded, upload.size)
          .catch((error) => this.logger.warn(`Recording the progress of file ${file.id} failed: ${String(error)}`));
      },
      uploadSuccess: async (url) => {
        const abstract = file.mimetype.startsWith("image/")
          ? await getImageAbstract(await upload.arrayBuffer().then((b) => Buffer.from(b)))
          : {};
        const isKept = await this.fileModel.finishUpload(file.id, url, abstract);
        if (!isKept) await this.storageApi.deleteData(url);
      },
      uploadFail: async () => {
        await this.fileModel
          .failUpload(file.id)
          .catch((error) => this.logger.error(`Failing the upload of file ${file.id} failed: ${String(error)}`));
      },
    });
  }
  async addFileFromLocal(
    localFile: LocalFile,
    purpose: string,
    group = "default",
    { origin, fileId }: { origin?: string; fileId?: string } = {},
  ): Promise<db.File> {
    const { size } = await FileManager.getFileStat(localFile);
    const mimetype = FileService.contentTypeOf(localFile.mimetype);
    const imageSize = mimetype.startsWith("image/") ? await getImageSize(localFile.localPath) : [0, 0];
    const data = { ...localFile, mimetype, url: "", imageSize, origin, size };
    const replacedUrl = fileId ? (await this.fileModel.loadFile(fileId))?.url : undefined;
    // An edge or station copying a file down from the cloud keeps the source's id so both sides
    // resolve the same reference.
    const file = fileId ? await this._writeFileWithId(fileId, data) : await this.fileModel.createFile(data);
    const path = FileService.pathOf({ id: file.id, filename: localFile.filename, mimetype }, purpose, group);
    const url = await this.storageApi.uploadDataFromLocal({ path, localPath: localFile.localPath, mimetype });
    const abstract = mimetype.startsWith("image/") ? await getImageAbstract(localFile.localPath) : {};
    await this.fileModel.finishUpload(file.id, url, abstract);
    //? Every copy lands under a fresh random key, so the object a re-copied file used to name would stay in the bucket.
    if (replacedUrl && replacedUrl !== url)
      await this.storageApi.deleteData(replacedUrl).catch((error) => {
        this.logger.warn(`Removing the object file ${file.id} was copied over from failed: ${String(error)}`);
      });
    return file.set({ status: "active", progress: 100, url, ...abstract });
  }
  private async _writeFileWithId(fileId: string, data: Partial<db.File>) {
    const existingFile = await this.fileModel.loadFile(fileId);
    if (existingFile) return await existingFile.set(data).save();
    return await this._createFileWithId(fileId, data);
  }
  //? A document built with an id counts as stored and saves as an update; create inserts under the given id.
  private async _createFileWithId(id: string, data: Partial<db.File>) {
    return await this.fileModel.createFile({ ...data, id } as unknown as db.FileInput);
  }
  async saveImageFromUri(
    uri: string,
    { cache, rename, header, onProgress, signal, stallTimeout, redirect }: SaveImageFromUriOptions = {},
  ): Promise<LocalFile> {
    const dirname = FileService.uriDownloadDir;
    if (uri.startsWith("data:")) return await FileManager.saveEncodedData(uri, dirname);
    const { readStream, totalBytes } = await FileManager.readUrlAsStreamWithSize(
      uri.startsWith("ipfs://") ? this.ipfsApi.getHttpsUri(uri) : uri,
      { headers: header, signal, redirect },
    );
    const filename = rename ?? this._filenameFromUri(uri);
    const localPath = `${dirname}/${filename}`;
    return await FileManager.writeStreamToFile(readStream, localPath, {
      cache,
      rename: filename,
      onProgress,
      totalBytes,
      signal,
      stallTimeout,
    });
  }
  private _filenameFromUri(uri: string) {
    let basename = "";
    try {
      basename = new URL(uri).pathname.split("/").pop() ?? "";
    } catch {
      basename = uri.split("/").pop()?.split("?")[0] ?? "";
    }
    const ext = basename.includes(".") ? `.${basename.split(".").pop()}` : "";
    return `${createDocumentId()}${ext}`;
  }
  private static pathOf(file: Pick<db.File, "id" | "filename" | "mimetype">, purpose: string, group: string | null) {
    return `${FileService.segmentOf(purpose)}/${FileService.segmentOf(group)}/${FileService.objectNameOf(file.id)}${FileService.extensionOf(file.filename, file.mimetype)}`;
  }
  //? The bucket serves anyone who names a key, and a document id is guessable, so the key carries a secret of its own.
  private static objectNameOf(fileId: string) {
    return `${fileId}-${createOpaqueToken(16)}`;
  }
  private static segmentOf(value: string | null) {
    return value?.replace(/[^A-Za-z0-9_-]/g, "") || "default";
  }
  //? Object storage serves an upload under the type it was stored with, and HTML or SVG served from there runs script.
  private static contentTypeOf(type: string) {
    const mimetype = type.split(";")[0]?.trim().toLowerCase() ?? "";
    return FileService.servedTypePattern.test(mimetype) && mimetype !== "image/svg+xml"
      ? mimetype
      : "application/octet-stream";
  }
  private static extensionOf(filename: string, contentType: string) {
    const ext = /\.([a-z0-9]{1,10})$/i.exec(filename)?.[1]?.toLowerCase();
    if (contentType === "application/octet-stream") return ext ? `.${ext}` : "";
    if (ext && Bun.file(`file.${ext}`).type.split(";")[0] === contentType) return `.${ext}`;
    const subtype = contentType.split("/")[1] ?? "";
    return /^[a-z0-9]{1,10}$/.test(subtype) ? `.${subtype}` : "";
  }
  private static uploadInputOf(upload: File, fileMeta: db.FileMeta) {
    return {
      progress: 0,
      url: "",
      imageSize: [0, 0] as [number, number],
      filename: upload.name,
      mimetype: FileService.contentTypeOf(upload.type),
      encoding: "7bit",
      lastModifiedAt: fileMeta.lastModifiedAt,
      size: upload.size,
    };
  }
  //? A URI can carry a presigned token in its query, so a log line names only its origin and drops every query.
  private static failureOf(uri: string, err: unknown) {
    const origin = uri.startsWith("data:") ? "data:" : URL.canParse(uri) ? new URL(uri).origin : "(invalid URI)";
    const reason = (err instanceof Error ? err.message : String(err)).replace(/\?\S*/g, "");
    return `${origin}: ${reason}`;
  }
}
