// What a browser keeps of files for the app, between two visits.

import { fileRefSandboxed } from "./kernel.ts";

const answered = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB did not answer"));
  });

/** An IndexedDB database with one store of rows, for what localStorage cannot hold: blobs and file handles. */
export class WebStore<Row extends { id: string }> {
  readonly #name: string;
  readonly #rows: string;
  #database: Promise<IDBDatabase> | null = null;

  constructor(name: string, rows: string) {
    this.#name = name;
    this.#rows = rows;
  }

  async all(): Promise<Row[]> {
    return await answered((await this.#store("readonly")).getAll() as IDBRequest<Row[]>);
  }

  async put(row: Row) {
    await this.#write((store) => store.put(row));
  }

  async delete(id: string) {
    await this.#write((store) => store.delete(id));
  }

  //? Asked by name: opening a database makes one, in every browser that will never hold a file for the app.
  async isThere(): Promise<boolean> {
    if (this.#database) return true;
    const databases = await globalThis.indexedDB?.databases?.().catch(() => []);
    return databases?.some(({ name }) => name === this.#name) ?? false;
  }

  //* A browser writes a file as the transaction ends, long after `put` answered.
  async #write(change: (store: IDBObjectStore) => IDBRequest) {
    const store = await this.#store("readwrite");
    const { transaction } = store;
    change(store);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB took a change back"));
    });
  }

  async #store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.#database ??= this.#open().catch((error: unknown) => {
      this.#database = null;
      throw error;
    });
    return (await this.#database).transaction(this.#rows, mode).objectStore(this.#rows);
  }

  async #open(): Promise<IDBDatabase> {
    const request = indexedDB.open(this.#name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(this.#rows, { keyPath: "id" });
    const database = await answered(request);
    //? A page that deletes the database, as at a sign-out, waits until every other one has closed it.
    database.onversionchange = () => {
      database.close();
      this.#database = null;
    };
    return database;
  }
}

//* A blob: address carries no header, so what a host serves sandboxed is served here as plain bytes. An <img> draws an
//* SVG by its type alone, so an SVG keeps it.
export const servedBlob = (blob: Blob) =>
  blob.type !== "image/svg+xml" && fileRefSandboxed(blob.type)
    ? blob.slice(0, blob.size, "application/octet-stream")
    : blob;
