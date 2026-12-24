import { type DocumentQuery, type DocumentSchema, isDocumentQueryNode } from "akanjs/document";
import type { QueryCompiler } from "./QueryCompiler";

//? A read of every match with no condition an index narrows by reads all live rows: through an index each is a lookup
//? of its own, three to four times the price of the table read in order, so that index pays only where few are live.
export class WholeRead {
  static readonly #scannedShare = 0.3;
  readonly #indexed: Set<string>;
  readonly #liveShare: () => number | undefined;

  constructor(schema: DocumentSchema, compiler: QueryCompiler, liveShare: () => number | undefined) {
    const leading = schema.indexes.flatMap(({ fields }) => {
      const [first, second] = Object.keys(fields);
      return first === "removedAt" && second ? [second] : [first];
    });
    //? What reaches this read of an array's items is not worth its side table, and no other index holds them.
    this.#indexed = new Set(leading.filter((path) => !compiler.isArrayPath(path)));
    this.#liveShare = liveShare;
  }

  isTableScan(query: DocumentQuery | undefined): boolean {
    const paths = WholeRead.#pathsOf(query ?? {});
    return (
      paths.length > 0 &&
      !paths.some((path) => path !== null && this.#indexed.has(path)) &&
      (this.#liveShare() ?? 0) > WholeRead.#scannedShare
    );
  }

  /** The path of each condition every match meets, null for one that is not on a path. */
  static #pathsOf(query: DocumentQuery): (string | null)[] {
    if (!isDocumentQueryNode(query)) return Object.keys(query);
    return query.kind === "all" ? query.queries.flatMap(WholeRead.#pathsOf) : [null];
  }
}
