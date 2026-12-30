import type { DocumentIndexDescriptor } from "akanjs/document";

export type SortTerms = readonly (readonly [path: string, direction: 1 | -1])[];
type OrderedIndex = Pick<DocumentIndexDescriptor, "fields" | "directed">;

/** The order a declared index holds its rows in, which it gives read forward and, turned, read backward. */
export class IndexOrder {
  /** Whether the index is one the database keeps in an order, as a text index is not. */
  static isOrdered({ fields }: OrderedIndex) {
    return Object.values(fields).every((order) => order === 1 || order === -1);
  }

  static directionOf({ fields, directed }: OrderedIndex, path: string): 1 | -1 {
    return directed && fields[path] === -1 ? -1 : 1;
  }

  /** Which way an index that holds the keys of `sort` side by side is read to give it; null where neither does. */
  static wayOf(index: OrderedIndex, sort: SortTerms): 1 | -1 | null {
    const ways = new Set(sort.map(([path, direction]) => (IndexOrder.directionOf(index, path) === direction ? 1 : -1)));
    const [way, ...others] = ways;
    return way && !others.length ? way : null;
  }

  static termsOf(index: OrderedIndex, paths: string[], way: 1 | -1): [path: string, direction: 1 | -1][] {
    return paths.map((path) => [path, IndexOrder.directionOf(index, path) === way ? 1 : -1]);
  }

  static isMixed(sort: SortTerms) {
    return sort.some(([, direction]) => direction !== sort[0]?.[1]);
  }

  /** Where the first key of `sort` is, the others right behind it; -1 for an index that holds them otherwise. */
  static placeOf({ fields }: OrderedIndex, sort: SortTerms): number {
    const columns = Object.keys(fields);
    const at = columns.indexOf(sort[0]?.[0] ?? "");
    return sort.every(([path], idx) => columns[at + idx] === path) ? at : -1;
  }
}
