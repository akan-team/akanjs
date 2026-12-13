import { PendingStoreEnsures } from "./PendingStoreEnsures";
import type { SqlDocumentStore } from "./SqlDocumentStore";

export class DocumentStores {
  readonly byRefName = new Map<string, SqlDocumentStore>();
  readonly #ensures = new PendingStoreEnsures();

  all() {
    return [...this.byRefName.values()];
  }

  of(refName: string, create: () => SqlDocumentStore) {
    const existing = this.byRefName.get(refName);
    if (existing) return existing;
    const store = create();
    this.byRefName.set(refName, store);
    this.#ensures.track(store.ensure());
    return store;
  }

  async settle() {
    await this.#ensures.settle();
  }
}
