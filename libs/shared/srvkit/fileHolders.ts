import { ConstantRegistry } from "akanjs/constant";
import { documentQueryHelper } from "akanjs/document";
import { type DatabaseAdaptor, RawDocumentTable } from "akanjs/service";

interface HoldingField {
  model: string;
  path: string;
  isText: boolean;
}

/** What still names a file: a live row of any model, in a declared `File` field, one inside an embedded value included. */
export class FileHolders {
  //? No filter looks into a list inside an embedded value, but the whole value read as text holds every id in it.
  static #fields() {
    const fields = new Map<string, HoldingField>();
    for (const { model, field, arrDepth } of ConstantRegistry.referencedBy("file")) {
      const [root = field] = field.split(".");
      const isText = arrDepth > (field === root ? 1 : 0);
      const path = isText ? root : field;
      fields.set(`${model}.${path}`, { model, path, isText });
    }
    return fields;
  }
  readonly #database: DatabaseAdaptor;
  constructor(database: DatabaseAdaptor) {
    this.#database = database;
  }
  /** Those of `fileIds` a row names, each with one field that does, such as `banner.image`. */
  async fieldsNaming(fileIds: string[]) {
    const naming = new Map<string, string>();
    for (const [name, field] of FileHolders.#fields()) {
      const unnamed = [...new Set(fileIds)].filter((fileId) => !naming.has(fileId));
      for (const fileId of await this.#namedIn(field, unnamed)) naming.set(fileId, name);
    }
    return naming;
  }
  //? No index is behind most of these fields, so each question reads the table: one for all ids, and more only on a hit.
  async #namedIn(field: HoldingField, fileIds: string[]): Promise<string[]> {
    if (!fileIds.length || !(await this.#isNaming(field, fileIds))) return [];
    if (fileIds.length === 1) return fileIds;
    const half = Math.ceil(fileIds.length / 2);
    return [
      ...(await this.#namedIn(field, fileIds.slice(0, half))),
      ...(await this.#namedIn(field, fileIds.slice(half))),
    ];
  }
  async #isNaming({ model, path, isText }: HoldingField, fileIds: string[]) {
    const store = this.#database.stores?.().find(({ table }) => table === model);
    if (!store) return await this.#mayNameAny(model);
    const q = documentQueryHelper;
    return !!(await store.exists(
      isText ? q.any(...fileIds.map((fileId) => ({ [path]: q.contains(fileId) }))) : { [path]: q.oneOf(fileIds) },
    ));
  }
  //? A module this server does not run has no store to ask, so any row of its table counts as one that names the file.
  async #mayNameAny(model: string) {
    const { dialect } = this.#database;
    if (!dialect) return true;
    const table = new RawDocumentTable(model, () => this.#database.getConnection(), dialect);
    return !!(await table.find({}, { limit: 1, withRemoved: false })).length;
  }
}
