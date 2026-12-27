// The files an installed web app is opened with (Chromium's launchQueue, from the manifest's file_handlers). The page
// may read a file only for a while, so each is copied, and a copy is too large for localStorage. akanjs's worker for a
// share with files writes its items here too (`akanjs/server/web/sharedFilesWorker.ts`).
import { fileRefSandboxed } from "../../../packages/core/src/kernel.ts";
import type { IncomingFile, IncomingItem, SkippedPart } from "./index.ts";
import { sharedWords } from "./sharedText.ts";

interface StoredFiles {
  id: string;
  at: number;
  account?: string;
  files: { name: string; blob: Blob }[];
  skipped: SkippedPart[];
  /** Missing: opened. */
  kind?: "share";
  title?: string;
  text?: string;
  url?: string;
}

interface LaunchParams {
  files?: readonly { name: string; getFile(): Promise<File> }[];
}

interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

const KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const DATABASE = "akan-incoming";
const STORE = "opened";

const answered = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB did not answer"));
  });

//* A blob: address carries no header, so what a host serves sandboxed is served here as plain bytes. An <img> draws an
//* SVG by its type alone, so an SVG keeps it.
const served = (blob: Blob) =>
  blob.type !== "image/svg+xml" && fileRefSandboxed(blob.type)
    ? blob.slice(0, blob.size, "application/octet-stream")
    : blob;

export class OpenedFiles {
  readonly #changed: () => void;
  readonly #queue = (globalThis as { launchQueue?: LaunchQueue }).launchQueue;
  /** One address for a file however often the list is read. */
  readonly #urls = new Map<string, string[]>();
  #database: Promise<IDBDatabase> | null = null;
  #watching = false;
  receiving = 0;

  constructor(changed: () => void) {
    this.#changed = changed;
  }

  /** The browser keeps a launch until somebody asks for it. `account`: who is signed in when it arrives. */
  watch(account: () => string | null) {
    if (!this.#queue || this.#watching) return;
    this.#watching = true;
    this.#queue.setConsumer(({ files }) => {
      if (files?.length) void this.#receive(files, account());
    });
  }

  async list(account: string | null): Promise<IncomingItem[]> {
    const items = await this.#all();
    return items.filter((item) => (item.account ?? null) === account).map((item) => this.#itemOf(item));
  }

  /** False: the item is none of these. */
  async done(id: string): Promise<boolean> {
    if (!(await this.#all()).some((item) => item.id === id)) return false;
    await this.#write((store) => store.delete(id));
    for (const url of this.#urls.get(id) ?? []) URL.revokeObjectURL(url);
    this.#urls.delete(id);
    return true;
  }

  /** Gives what arrived while nobody was signed in to `account`; true when there was some. */
  async claim(account: string): Promise<boolean> {
    const unclaimed = (await this.#all()).filter((item) => item.account === undefined);
    for (const item of unclaimed) await this.#write((store) => store.put({ ...item, account }));
    return unclaimed.length > 0;
  }

  async #receive(handles: NonNullable<LaunchParams["files"]>, account: string | null) {
    this.receiving += 1;
    this.#changed();
    const item: StoredFiles = { id: crypto.randomUUID(), at: Date.now(), files: [], skipped: [] };
    if (account) item.account = account;
    for (const handle of handles) {
      try {
        item.files.push({ name: handle.name, blob: await handle.getFile() });
      } catch {
        item.skipped.push({ name: handle.name, reason: "unreadable" });
      }
    }
    try {
      await this.#write((store) => store.put(item));
    } catch {
      const left = item.files.map(({ name }): SkippedPart => ({ name, reason: "size" }));
      const without = { ...item, files: [], skipped: [...item.skipped, ...left] };
      await this.#write((store) => store.put(without)).catch((error: unknown) =>
        console.warn("[akan-native] incoming: a file could not be stored", error),
      );
    }
    this.receiving -= 1;
    this.#changed();
  }

  #itemOf({ id, at, files, skipped, ...share }: StoredFiles): IncomingItem {
    const urls = this.#urls.get(id) ?? files.map(({ blob }) => URL.createObjectURL(served(blob)));
    this.#urls.set(id, urls);
    return {
      id,
      kind: share.kind ?? "open",
      at,
      ...sharedWords(share),
      files: files.map(({ name, blob }, i): IncomingFile => ({
        url: urls[i] ?? "",
        mime: blob.type || "application/octet-stream",
        size: blob.size,
        name,
      })),
      skipped,
    };
  }

  async #all(): Promise<StoredFiles[]> {
    if (!(await this.#isUsed())) return [];
    const stored = await this.#store("readonly")
      .then((store) => answered(store.getAll() as IDBRequest<StoredFiles[]>))
      .catch((error: unknown) => {
        console.warn("[akan-native] incoming: the opened files cannot be read", error);
        return [];
      });
    const old = stored.filter(({ at }) => at <= Date.now() - KEPT_MS);
    for (const { id } of old) await this.#write((store) => store.delete(id));
    return stored.filter((item) => !old.includes(item));
  }

  //? Asked by name: opening a database makes one, in every browser that will never hold a file for the app.
  async #isUsed(): Promise<boolean> {
    if (this.#queue || this.#database) return true;
    const databases = await globalThis.indexedDB?.databases?.().catch(() => []);
    return databases?.some(({ name }) => name === DATABASE) ?? false;
  }

  async #store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    this.#database ??= this.#open().catch((error: unknown) => {
      this.#database = null;
      throw error;
    });
    return (await this.#database).transaction(STORE, mode).objectStore(STORE);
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

  async #open(): Promise<IDBDatabase> {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    return await answered(request);
  }
}
