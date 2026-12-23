import type { QueryOf } from "akanjs/constant";
import { type DocumentProjection, documentQueryHelper } from "akanjs/document";
import { type DocumentStore, DocumentStoreError } from "akanjs/service";
import { timedQuery } from "./timedQuery";

type BatchedFind = Omit<NonNullable<Parameters<DocumentStore["find"]>[1]>, "select" | "sample"> & {
  select?: DocumentProjection<any> | null;
};

export class FindBatches {
  static readonly #defaultSize = 500;
  static readonly #largest = 5000;

  //? A task, not a microtask: SQLite answers without leaving the thread, and only a task lets a waiting request in.
  static #nextTurn() {
    return new Promise<void>((resolve) => setImmediate(resolve));
  }

  static of(
    store: DocumentStore,
    modelName: string,
    query: QueryOf<any>,
    options: BatchedFind,
    size = FindBatches.#defaultSize,
  ): AsyncGenerator<any[], void> {
    if (!Number.isInteger(size) || size < 1 || size > FindBatches.#largest)
      throw new DocumentStoreError(
        "invalidQuery",
        `batches takes 1 to ${FindBatches.#largest} rows at a time, not ${size} (on "${modelName}")`,
      );
    return FindBatches.#read(store, modelName, query, options, size);
  }

  static async *#read(
    store: DocumentStore,
    modelName: string,
    query: QueryOf<any>,
    { select, ...options }: BatchedFind,
    size: number,
  ) {
    const ids = await timedQuery(modelName, "findIds", () => store.findIds(query, options));
    const scope = options.withRemoved ? { withRemoved: true } : {};
    for (let at = 0; at < ids.length; at += size) {
      await FindBatches.#nextTurn();
      const asked = ids.slice(at, at + size);
      const found = await timedQuery(modelName, "find", () =>
        store.find({ id: documentQueryHelper.oneOf(asked) }, { ...scope, ...(select ? { select } : {}) }),
      );
      const byId = new Map(found.map((doc: { id: string }) => [doc.id, doc]));
      const batch = asked.flatMap((id) => byId.get(id) ?? []);
      if (batch.length) yield batch;
    }
  }
}
