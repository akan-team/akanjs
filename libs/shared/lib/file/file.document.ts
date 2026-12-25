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
  }
  async countUploadedBy(ids: string[], uploader: string) {
    return await this.File.count({ id: q.oneOf(ids), uploader });
  }
  async findWithRemoved(id: string) {
    return await this.File.findById(id, null, { withRemoved: true });
  }
  async purgeFile(id: string) {
    await this.File.purgeMany({ id });
  }
  async progressUpload(id: string, loadSize: number | undefined, totalSize: number) {
    const progress = Math.floor(((loadSize ?? 0) / (totalSize || 1)) * 100);
    await this.File.updateOne({ id, status: "uploading" }, { progress });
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
