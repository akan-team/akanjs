import type { SqlDocumentStore } from "./SqlDocumentStore";

export class DocumentStores {
  readonly byRefName = new Map<string, SqlDocumentStore>();

  all() {
    return [...this.byRefName.values()];
  }

  //? Its `ensure()` takes no handler here: a failure belongs to whoever awaits it, and with nobody waiting it has to
  //? surface as an unhandled rejection.
  of(refName: string, create: () => SqlDocumentStore) {
    const existing = this.byRefName.get(refName);
    if (existing) return existing;
    const store = create();
    this.byRefName.set(refName, store);
    void store.ensure();
    return store;
  }

  /** Lets every table being prepared finish against a live connection. Call before closing it. */
  async settle() {
    //? Every `ensure()` statement is `IF NOT EXISTS`, so one cut short by the close reruns on the next boot.
    await Promise.allSettled(this.all().map((store) => store.ensure()));
    await Promise.allSettled(this.all().map((store) => store.close()));
  }
}
