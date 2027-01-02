import {
  type DocumentIndexDescriptor,
  type DocumentQuery,
  type DocumentSchema,
  isDocumentQueryNode,
} from "akanjs/document";
import { type Condition, type Conjunct, FilterParts } from "./FilterParts";
import { IndexOrder } from "./IndexOrder";
import type { QueryCompiler } from "./QueryCompiler";

interface PartIndex {
  index: DocumentIndexDescriptor;
  known: Condition[];
}

//? A read of every match with no condition an index narrows by reads all live rows: through an index each is a lookup
//? of its own, three to four times the price of the table read in order, so that index pays only where few are live.
export class WholeRead {
  static readonly #scannedShare = 0.3;
  readonly #indexed: ReadonlySet<string>;
  readonly #parts: PartIndex[];
  readonly #liveShare: () => number | undefined;
  readonly #compiler: QueryCompiler;

  constructor(schema: DocumentSchema, compiler: QueryCompiler, liveShare: () => number | undefined) {
    const built = schema.indexes.filter(IndexOrder.isOrdered);
    const leading = built.flatMap(({ fields }) => {
      const [first, second] = Object.keys(fields);
      return first === "removedAt" && second ? [second] : [first];
    });
    //? What reaches this read of an array's items is not worth its side table, and no other index holds them.
    this.#indexed = new Set(leading.filter((path) => !compiler.isArrayPath(path)));
    this.#parts = built.flatMap((index) => {
      const known = index.where ? FilterParts.of(index.where) : [];
      const isPlain = known.length > 0 && known.every((part) => "path" in part);
      return isPlain ? [{ index, known: known as Condition[] }] : [];
    });
    this.#liveShare = liveShare;
    this.#compiler = compiler;
  }

  isTableScan(query: DocumentQuery | undefined): boolean {
    const conjuncts = FilterParts.of(query ?? {});
    const asked = conjuncts.map((part) => ("path" in part ? this.#asList(part) : part));
    const parts = this.#parts.filter(({ known }) =>
      known.every((part) => FilterParts.isMet(this.#asList(part), asked) && !this.#compiler.isUntold(part, conjuncts)),
    );
    if (!conjuncts.length || parts.some(WholeRead.#seeksRemoval)) return false;
    const isNarrowed = parts.length > 0 ? this.#isNarrowing : this.#isNamed;
    return !conjuncts.some(isNarrowed) && this.isMostlyLive();
  }

  isMostlyLive() {
    return this.liveShare > WholeRead.#scannedShare;
  }

  /** 0 while it is not known. */
  get liveShare() {
    return this.#liveShare() ?? 0;
  }

  #asList(part: Condition): Condition {
    return this.#compiler.takesOneForValue(part.path) ? FilterParts.asList(part) : part;
  }

  static #seeksRemoval({ index, known }: PartIndex) {
    return Object.keys(index.fields)[0] === "removedAt" && known.some(({ path }) => path === "removedAt");
  }

  readonly #isNamed = ({ query }: Conjunct): boolean =>
    !isDocumentQueryNode(query) && Object.keys(query).some((path) => this.#indexed.has(path));

  //? By a value it must not have, an index is read from end to end: it spares lookups, and finds nothing sooner. That
  //? is the index of all live rows, taken for as cheap as a small one of part of them that holds every match.
  readonly #isNarrowing = (part: Conjunct): boolean => {
    const isExcluding =
      "path" in part && (part.node.op === "notOneOf" || (part.node.op === "ne" && part.node.value !== null));
    return !isExcluding && this.#isNamed(part);
  };
}
