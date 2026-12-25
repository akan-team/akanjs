import type { DocumentIndexDescriptor } from "akanjs/document";
import { DeclaredIndexes } from "./DeclaredIndexes";
import type { QueryCompiler } from "./QueryCompiler";

export interface LongText {
  path: string;
  /** The longest `maxlength` that fits however little the text compresses. */
  maxlength: number;
}

/**
 * The texts of an index that Postgres may refuse a row for. An entry of a B-tree there holds 2,704 bytes, a third of a
 * page, and is compressed first, so only a `maxlength` says beforehand that a text fits.
 */
export class IndexedTexts {
  static readonly #entryBytes = 2704;
  static readonly #headerBytes = 16;
  static readonly #otherBytes = 32;
  static readonly #lengthBytes = 4;
  //* UTF-8 takes at most three bytes for each unit `String.length` counts.
  static readonly #unitBytes = 3;
  //* The table beside the model's holds an element cut to 255 characters.
  static readonly #elementBytes = 1024;

  static warningOf(table: string, indexes: DocumentIndexDescriptor[], compiler: QueryCompiler): string | null {
    const shortest = new Map<string, number>();
    for (const paths of IndexedTexts.pathsOf(indexes))
      for (const { path, maxlength } of IndexedTexts.longIn(paths, compiler))
        shortest.set(path, Math.min(maxlength, shortest.get(path) ?? maxlength));
    if (!shortest.size) return null;
    const texts = [...shortest].map(([path, maxlength]) => `${path} (maxlength: ${maxlength})`).join(", ");
    return `Postgres refuses to save a "${table}" with over about 2,600 bytes of text in an index, which SQLite takes. Keep these fields short enough: ${texts}`;
  }

  static pathsOf(indexes: DocumentIndexDescriptor[]) {
    return indexes.filter(DeclaredIndexes.builds).map(({ fields }) => Object.keys(fields));
  }

  static longIn(paths: string[], compiler: QueryCompiler): LongText[] {
    const texts: { path: string; maxlength?: number }[] = [];
    let room = IndexedTexts.#entryBytes - IndexedTexts.#headerBytes;
    for (const path of paths) {
      const props = compiler.propsOf(path);
      const isText = !props?.isArray && (props?.modelRef as unknown) === String && !props?.enum;
      if (!isText || props?.type === "email") {
        room -= props?.isArray ? IndexedTexts.#elementBytes : IndexedTexts.#otherBytes;
        continue;
      }
      room -= IndexedTexts.#lengthBytes;
      texts.push({ path, maxlength: props?.maxlength });
    }
    const unitsOf = (among: { maxlength?: number }[]) => among.reduce((sum, { maxlength = 0 }) => sum + maxlength, 0);
    const units = Math.floor(room / IndexedTexts.#unitBytes);
    const endless = texts.filter(({ maxlength }) => maxlength === undefined);
    if (!endless.length && unitsOf(texts) <= units) return [];
    const long = endless.length ? endless : texts;
    const left = units - unitsOf(texts.filter((text) => !long.includes(text)));
    const maxlength = Math.max(Math.floor(left / long.length / 10) * 10, 10);
    return long.map(({ path }) => ({ path, maxlength }));
  }
}
