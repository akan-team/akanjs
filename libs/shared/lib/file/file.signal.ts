import { Account, Admin, Every, Self } from "@libs/shared/srvkit";
import { ID, Int, Upload } from "akanjs/base";
import { endpoint, internal, None, Public, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class FileInternal extends internal(srv.file, ({ interval, cron }) => ({
  failStaleUploads: interval(5 * 60 * 1000).exec(async function () {
    await this.fileService.failStaleUploads();
  }),
  sweepFileParts: cron("40 4 * * *", { serverMode: "batch" }).exec(async function () {
    await this.fileService.sweepFileParts();
  }),
})) {}

// Ids are guessable (time + process + counter) and a read checks no owner, so a read by id is for a signed-in account
// only, and a batch read is the console's: an open `inIds` let anyone sweep candidate ids for other tenants' file urls.
// A File a page shows reaches it resolved through that page's own record, which these guards never see.
export class FileSlice extends slice(srv.file, { guards: { root: Admin, get: Every, cru: None } }, (init) => ({
  inIds: init({ guards: [Admin], mcp: false })
    .search("ids", [ID])
    .exec(async function (ids) {
      return await this.fileService.queryByIds(ids ?? []);
    }),
})) {}

export class FileEndpoint extends endpoint(srv.file, ({ mutation }) => ({
  addFiles: mutation([cnst.File], {
    guards: [Every],
    fileUpload: true,
    mcp: false,
    errors: { 400: ["file.error.fileStreamsAndMetasMismatch"], 413: ["file.error.fileTooLarge"] },
  })
    .body("files", [Upload])
    .body("metas", String, { example: `[{"lastModifiedAt":"2024-01-14T15:32:47.766Z","size":0}]` })
    .body("type", String, { example: "user" })
    .body("parentId", ID, { nullable: true })
    .with(Self, { nullable: true })
    .exec(async function (files, metas, type, parentId, self) {
      return await this.fileService.addFiles(files, this.fileService.metasOf(metas), type, parentId, self?.id);
    }),
  requestFileUpload: mutation(cnst.FileUploadTicket, { guards: [Every] })
    .body("type", String)
    .body("parentId", ID, { nullable: true })
    .with(Self, { nullable: true })
    .exec(async function (type, parentId, self) {
      return await this.fileService.requestFileUpload(type, parentId ?? undefined, self?.id);
    }),
  // The ticket is the credential, so a caller with no session passes here and the service spends it or refuses.
  //? No `fileUpload: true`: the store's upload action binds to the one endpoint carrying it, which is addFiles.
  addFilesByTicket: mutation([cnst.File], {
    guards: [Public],
    mcp: false,
    rateLimit: { calls: 20 },
    errors: { 401: ["file.error.invalidUploadTicket"], 413: ["file.error.fileTooLarge"] },
  })
    .body("files", [Upload])
    .body("ticket", String)
    .exec(async function (files, ticket) {
      return await this.fileService.addFilesByTicket(files, ticket);
    }),
  startFileUpload: mutation(cnst.FileUploadKey, {
    guards: [Every],
    mcp: false,
    rateLimit: { calls: 60, by: "account" },
    errors: { 400: ["file.error.fileEmpty"], 413: ["file.error.fileTooLarge"] },
  })
    .body("filename", String)
    .body("mimetype", String)
    .body("size", Int)
    .body("lastModifiedAt", Date, { nullable: true })
    .body("type", String)
    .body("parentId", ID, { nullable: true })
    .with(Account)
    .exec(async function (filename, mimetype, size, lastModifiedAt, type, parentId, account) {
      return await this.fileService.startFileUpload(
        { filename, mimetype, size, lastModifiedAt: lastModifiedAt ?? null },
        type,
        parentId ?? undefined,
        account,
      );
    }),
  // The key is the credential, as the ticket above: a phone sends the parts while no page and no session is awake.
  addFilePart: mutation(cnst.File, {
    guards: [Public],
    mcp: false,
    rateLimit: { calls: 600 },
    errors: { 400: ["file.error.filePartMismatch"], 401: ["file.error.invalidUploadKey"] },
  })
    .body("part", Upload)
    .body("fileId", ID)
    .body("key", String)
    .body("index", Int)
    .exec(async function (part, fileId, key, index) {
      return await this.fileService.addFilePart(part, fileId, key, index);
    }),
})) {}
