import type { Cls } from "akanjs/base";
import type { QueryOf } from "akanjs/constant";
import type { ListQueryOption } from "akanjs/document";
import { type DatabaseService, type DocumentStore, ServiceModel } from "akanjs/service";

type ListFn = (query?: QueryOf<any>, queryOption?: ListQueryOption) => Promise<unknown[]>;
export type RowsFn = (
  this: { __store: DocumentStore },
  light: Cls,
  query?: QueryOf<any>,
  queryOption?: ListQueryOption,
) => Promise<string | null>;

/** A slice's list as response text, read only where the framework's own `__list` would have read it. */
export class ListRows {
  static readonly #byList = new WeakMap<ListFn, RowsFn>();
  static mark(list: ListFn, rows: RowsFn) {
    ListRows.#byList.set(list, rows);
  }

  static async textOf(
    service: DatabaseService,
    light: Cls,
    query: QueryOf<any>,
    queryOption: ListQueryOption,
  ): Promise<string | null> {
    if ((service.__list as unknown) !== ServiceModel.listDocuments) return null;
    const model = service.__databaseModel;
    const rows = ListRows.#byList.get(model.__list as unknown as ListFn);
    return rows ? await rows.call(model as unknown as { __store: DocumentStore }, light, query, queryOption) : null;
  }
}
