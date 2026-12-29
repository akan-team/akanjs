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

/** The reads of live rows that SQLite answers sooner when no index is offered `removedAt`, which most of them lead with. */
export class LiveUnindexed {
  static readonly #scannedShare = 0.3;
  readonly #sought: ReadonlySet<string>;
  readonly #sorted: ReadonlySet<string>;
  readonly #parts: PartIndex[];
  readonly #liveShare: () => number | undefined;

  constructor(schema: DocumentSchema, compiler: QueryCompiler, liveShare: () => number | undefined) {
    const built = schema.indexes.filter(IndexOrder.isOrdered);
    this.#sorted = new Set(
      built.flatMap(({ fields }) => {
        const [first, second] = Object.keys(fields);
        return first === "removedAt" && second ? [second] : [first];
      }),
    );
    //? What reaches a whole read of an array's items is not worth its side table, and no other index holds them.
    this.#sought = new Set([...this.#sorted].filter((path) => !compiler.isArrayPath(path)));
    this.#parts = built.flatMap((index) => {
      const known = index.where ? FilterParts.of(index.where) : [];
      const isPlain = known.length > 0 && known.every((part) => "path" in part);
      return isPlain ? [{ index, known: known as Condition[] }] : [];
    });
    this.#liveShare = liveShare;
  }

  //? A read of every match with no condition an index narrows by reads all live rows: through an index each is a lookup
  //? of its own, three to four times the price of the table read in order, so that index pays only where few are live.
  forWhole(query: DocumentQuery | undefined): boolean {
    const conjuncts = FilterParts.of(query ?? {});
    const parts = this.#partsOf(conjuncts);
    if (!conjuncts.length || parts.some((part) => LiveUnindexed.#isLed(part) && LiveUnindexed.#asksRemoval(part)))
      return false;
    const isNarrowed = parts.length > 0 ? LiveUnindexed.#isNarrowing : LiveUnindexed.#isNamed;
    return !conjuncts.some((part) => isNarrowed(part, this.#sought)) && this.#isMostlyLive();
  }

  //? SQLite takes an index sought by a condition to cost no more than one read from end to end. Beside a small index of
  //? part of the rows, which `removedAt` does not lead, the index of all live rows looks as cheap, and is walked instead.
  forPage(query: DocumentQuery | undefined, sort: Record<string, 1 | -1>): boolean {
    if (!this.#parts.length) return false;
    const conjuncts = FilterParts.of(query ?? {});
    if (!conjuncts.every((part) => "path" in part && !LiveUnindexed.#isNarrowing(part, this.#sorted))) return false;
    const terms = Object.entries(sort);
    const walked = this.#partsOf(conjuncts).filter(
      (part) =>
        IndexOrder.placeOf(part.index, terms) === Number(LiveUnindexed.#isLed(part)) &&
        !!IndexOrder.wayOf(part.index, terms),
    );
    const isOffered = walked.some((part) => LiveUnindexed.#isLed(part) || LiveUnindexed.#asksRemoval(part));
    return walked.length > 0 && !isOffered && this.#isMostlyLive();
  }

  #isMostlyLive() {
    return (this.#liveShare() ?? 0) > LiveUnindexed.#scannedShare;
  }

  /** The indexes of part of the rows that hold every live match. */
  #partsOf(conjuncts: Conjunct[]) {
    return this.#parts.filter(({ known }) => known.every((part) => FilterParts.isMet(part, conjuncts)));
  }

  static #isLed({ index }: PartIndex) {
    return Object.keys(index.fields)[0] === "removedAt";
  }

  static #asksRemoval({ known }: PartIndex) {
    return known.some(({ path }) => path === "removedAt");
  }

  static #isNamed({ query }: Conjunct, indexed: ReadonlySet<string>): boolean {
    return !isDocumentQueryNode(query) && Object.keys(query).some((path) => indexed.has(path));
  }

  //? By a value it must not have, an index is read from end to end: it spares lookups, and finds nothing sooner.
  static #isNarrowing(part: Conjunct, indexed: ReadonlySet<string>): boolean {
    const isExcluding =
      "path" in part && (part.node.op === "notOneOf" || (part.node.op === "ne" && part.node.value !== null));
    return !isExcluding && LiveUnindexed.#isNamed(part, indexed);
  }
}
