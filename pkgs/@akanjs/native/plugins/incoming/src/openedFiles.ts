// The files an installed web app is opened with (Chromium's launchQueue, from the manifest's file_handlers). The page
// may read a file only for a while, so each is copied, and a copy is too large for localStorage. akanjs's worker for a
// share with files writes its items here too (`akanjs/server/web/sharedFilesWorker.ts`).
import { servedBlob, WebStore } from "../../../packages/core/src/webFiles.ts";
import { type FileHandle, hasFileHandles, webDocuments } from "../../documents/src/webDocuments.ts";
import type { IncomingFile, IncomingItem, SkippedPart } from "./index.ts";
import { sharedWords } from "./sharedText.ts";

interface StoredFiles {
  id: string;
  at: number;
  account?: string;
  files: { name: string; blob: Blob; document?: { id: string; version: string } }[];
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

export class OpenedFiles {
  readonly #changed: () => void;
  readonly #queue = (globalThis as { launchQueue?: LaunchQueue }).launchQueue;
  /** One address for a file however often the list is read. */
  readonly #urls = new Map<string, string[]>();
  readonly #store = new WebStore<StoredFiles>("akan-incoming", "opened");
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
    return Promise.all(items.filter((item) => (item.account ?? null) === account).map((item) => this.#itemOf(item)));
  }

  /** False: the item is none of these. */
  async done(id: string): Promise<boolean> {
    if (!(await this.#all()).some((item) => item.id === id)) return false;
    await this.#store.delete(id);
    for (const url of this.#urls.get(id) ?? []) URL.revokeObjectURL(url);
    this.#urls.delete(id);
    return true;
  }

  /** Gives what arrived while nobody was signed in to `account`; true when there was some. */
  async claim(account: string): Promise<boolean> {
    const unclaimed = (await this.#all()).filter((item) => item.account === undefined);
    for (const item of unclaimed) await this.#store.put({ ...item, account });
    return unclaimed.length > 0;
  }

  async #receive(handles: NonNullable<LaunchParams["files"]>, account: string | null) {
    this.receiving += 1;
    this.#changed();
    const item: StoredFiles = { id: crypto.randomUUID(), at: Date.now(), files: [], skipped: [] };
    if (account) item.account = account;
    for (const handle of handles) {
      try {
        const blob = await handle.getFile();
        const document = hasFileHandles() ? await webDocuments.keep(handle as FileHandle, blob) : undefined;
        item.files.push({
          name: handle.name,
          blob,
          ...(document ? { document: { id: document.id, version: document.version } } : {}),
        });
      } catch {
        item.skipped.push({ name: handle.name, reason: "unreadable" });
      }
    }
    try {
      await this.#store.put(item);
    } catch {
      const left = item.files.map(({ name }): SkippedPart => ({ name, reason: "size" }));
      const without = { ...item, files: [], skipped: [...item.skipped, ...left] };
      await this.#store
        .put(without)
        .catch((error: unknown) => console.warn("[akan-native] incoming: a file could not be stored", error));
    }
    this.receiving -= 1;
    this.#changed();
  }

  async #itemOf({ id, at, files, skipped, ...share }: StoredFiles): Promise<IncomingItem> {
    const urls = this.#urls.get(id) ?? files.map(({ blob }) => URL.createObjectURL(servedBlob(blob)));
    this.#urls.set(id, urls);
    const documents = await Promise.all(
      files.map(({ document }) => document && webDocuments.read(document.id, document.version)),
    );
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
        ...(documents[i] ? { document: documents[i] } : {}),
      })),
      skipped,
    };
  }

  async #all(): Promise<StoredFiles[]> {
    if (!this.#queue && !(await this.#store.isThere())) return [];
    const stored = await this.#store.all().catch((error: unknown) => {
      console.warn("[akan-native] incoming: the opened files cannot be read", error);
      return [];
    });
    const old = stored.filter(({ at }) => at <= Date.now() - KEPT_MS);
    for (const { id } of old) await this.#store.delete(id);
    return stored.filter((item) => !old.includes(item));
  }
}
