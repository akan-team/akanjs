import { type Dayjs, ID } from "akanjs/base";
import { plainFieldsOf } from "akanjs/common";
import { by, documentQueryHelper as q, from, into, type SchemaOf } from "akanjs/document";
import * as cnst from "../cnst";
import type * as db from "../db";

export class FileFilter extends from(cnst.File, (filter) => ({
  query: {
    byIds: filter()
      .arg("ids", [ID])
      .query((ids, q) => ({ id: q.oneOf(ids) })),
    byOrigin: filter()
      .arg("origin", String)
      .query((origin) => ({ origin, status: "active" })),
  },
  sort: {},
})) {}

export class File extends by(cnst.File) {}

export class FileModel extends into(File, FileFilter, cnst.file, () => ({})) {
  static override _onSchema(schema: SchemaOf<FileModel, File>) {
    schema.index({ status: 1, updatedAt: 1 });
    schema.index({ uploader: 1, createdAt: -1 }, { name: "file_uploader" }); // without `removedAt`: removed rows count too
  }
  async countUploadedBy(ids: string[], uploader: string) {
    return await this.File.count({ id: q.oneOf(ids), uploader });
  }
  async listUploadsOf(uploader: string) {
    return await this.File.find({ uploader }, null, { withRemoved: true });
  }
  // Those of the files that `uploader` did not upload: another person's, an administrator's or the server's own.
  async listIdsOfOthers(ids: string[], uploader: string) {
    const files = await this.File.find({ id: q.oneOf(ids) }, { uploader: true });
    return files.filter((file) => file.uploader !== uploader).map((file) => file.id);
  }
  async listUnownedIds(ids: string[]) {
    if (!ids.length) return [];
    const files = await this.File.find(q.all({ id: q.oneOf(ids) }, q.empty("uploader")), null, { withRemoved: true });
    return files.map((file) => file.id);
  }
  async claimUnowned(ids: string[], uploader: string) {
    if (!ids.length) return;
    await this.File.updateMany(q.all({ id: q.oneOf(ids) }, q.empty("uploader")), { uploader }, { withRemoved: true });
  }
  // Only the address stays, on a removed row that names nobody, so the object can still be found and deleted.
  async disownRemoved(ids: string[]) {
    await this.File.updateMany(
      { id: q.oneOf(ids) },
      ({ set, unset }) => ({ uploader: unset(), abstractData: unset(), origin: unset(), filename: set("") }),
      { withRemoved: true },
    );
    await this.File.removeMany({ id: q.oneOf(ids) });
  }
  async progressUpload(id: string, loadSize: number | undefined, totalSize: number) {
    const progress = Math.floor(((loadSize ?? 0) / (totalSize || 1)) * 100);
    const { modifiedCount } = await this.File.updateOne({ id, status: "uploading" }, { progress });
    return !!modifiedCount;
  }
  async finishUpload(id: string, url: string, data: Partial<db.FileInput>) {
    const { modifiedCount } = await this.File.updateOne({ id }, { ...data, url, progress: 100, status: "active" });
    return !!modifiedCount;
  }
  // uploading -> failed: the storage refused the bytes or the row could not be finished.
  async failUpload(id: string) {
    const { modifiedCount } = await this.File.updateOne({ id, status: "uploading" }, { status: "failed" });
    return !!modifiedCount;
  }
  // uploading -> failed: parts are still missing. A file whose last part has come was answered for, so it goes on.
  async failUnsent(id: string) {
    const { modifiedCount } = await this.File.updateOne(
      { id, status: "uploading", ...q.empty("joiningUntil") },
      { status: "failed" },
    );
    return !!modifiedCount;
  }
  // uploading -> failed: no progress since `idleSince`, so the instance streaming it is gone and nothing will finish it.
  // A file sent in parts waits for its sender, a phone that may be asleep, until its key ends.
  async failStaleUploads(idleSince: Dayjs) {
    const { modifiedCount } = await this.File.updateMany(
      { status: "uploading", updatedAt: q.lt(idleSince.toDate()), ...q.empty("partsUntil") },
      { status: "failed" },
    );
    return modifiedCount;
  }
  async listLapsedParts(now: Dayjs, limit: number) {
    return await this.File.find({
      status: "uploading",
      partsUntil: q.lt(now.toDate()),
      ...q.empty("joiningUntil"),
    }).limit(limit);
  }
  async listDroppedJoins(now: Dayjs, limit: number) {
    return await this.File.find({ status: "uploading", joiningUntil: q.lt(now.toDate()) }).limit(limit);
  }
  // The parts are all there. From here on the row waits for an instance, past the end of its key and over a restart.
  async readyToJoin(id: string) {
    const { modifiedCount } = await this.File.updateOne(
      { id, status: "uploading", ...q.empty("joiningUntil") },
      { joiningUntil: new Date() },
    );
    return !!modifiedCount;
  }
  // Only one instance puts the parts together at a time; the hold of one that died runs out.
  async holdJoin(id: string, parts: db.FileParts, until: Dayjs) {
    const { modifiedCount } = await this.File.updateOne(
      { id, status: "uploading", joiningUntil: q.lte(new Date()) },
      { joiningUntil: until, parts: plainFieldsOf(parts) },
    );
    return !!modifiedCount;
  }
  async keepJoin(id: string, until: Dayjs) {
    await this.File.updateOne({ id, status: "uploading" }, { joiningUntil: until });
  }
}
