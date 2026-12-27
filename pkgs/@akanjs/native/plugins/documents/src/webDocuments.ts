// The file handles of a browser (Chrome and Edge on a computer). One reaches the page when the person picks a file or
// opens it with the installed app; kept in IndexedDB it is good for later visits, where the browser may ask again.

import { akanNativeGlobal } from "../../../packages/core/src/boot.ts";
import { errorName } from "../../../packages/core/src/errors.ts";
import { servedBlob, WebStore } from "../../../packages/core/src/webFiles.ts";
import {
  type DocumentProblem,
  KEPT_DOCUMENTS,
  type KeptDocument,
  type OpenedDocument,
  type ReadDocument,
  type SavedDocument,
} from "./common.ts";

type Mode = "read" | "readwrite";

/** What TypeScript's DOM library does not have yet of FileSystemFileHandle. */
export interface FileHandle extends FileSystemFileHandle {
  queryPermission(options: { mode: Mode }): Promise<PermissionState>;
  requestPermission(options: { mode: Mode }): Promise<PermissionState>;
}

interface StoredHandle {
  id: string;
  at: number;
  account?: string;
  handle: FileHandle;
}

const PROBLEMS: Record<string, DocumentProblem> = {
  NotFoundError: "gone",
  NotAllowedError: "refused",
  SecurityError: "refused",
  NoModificationAllowedError: "refused",
  QuotaExceededError: "size",
};

/** Safari and Firefox have none, and neither has a browser on a phone. */
export const hasFileHandles = () => "showOpenFilePicker" in globalThis && "indexedDB" in globalThis;

const signedIn = () => {
  const mark = akanNativeGlobal().person?.();
  return mark && mark !== "anon" ? mark : null;
};

const isAllowed = async (handle: FileHandle, mode: Mode) =>
  (await handle.queryPermission({ mode })) === "granted" || (await handle.requestPermission({ mode })) === "granted";

const versionOf = ({ size, lastModified }: File) => `${size}-${lastModified}`;

const answerOf = async <T>(work: () => Promise<T>): Promise<T | { reason: DocumentProblem }> => {
  try {
    return await work();
  } catch (error) {
    const reason = PROBLEMS[errorName(error) ?? ""];
    if (reason) return { reason };
    throw error;
  }
};

export class WebDocuments {
  readonly #store = new WebStore<StoredHandle>("akan-documents", "kept");

  /** Undefined in a browser that keeps nothing, as in a private window. */
  async keep(handle: FileHandle, file: File): Promise<ReadDocument | undefined> {
    try {
      const mine = await this.#mine();
      const same = await Promise.all(mine.map((one) => one.handle.isSameEntry(handle)));
      const kept = await this.#putFirst({ ...(mine[same.indexOf(true)] ?? { id: crypto.randomUUID() }), handle }, mine);
      for (const { id } of mine.filter(({ id }) => id !== kept.id).slice(KEPT_DOCUMENTS - 1))
        await this.#store.delete(id);
      return { ...(await this.#keptOf(kept)), version: versionOf(file) };
    } catch (error) {
      console.warn("[akan-native] documents: the browser does not keep the file", error);
      return undefined;
    }
  }

  /** The document of a file read before, while it is kept. */
  async read(id: string, version: string): Promise<ReadDocument | undefined> {
    const kept = await this.#find(id).catch(() => undefined);
    return kept && { ...(await this.#keptOf(kept)), version };
  }

  async recent(): Promise<KeptDocument[]> {
    const listed = await Promise.all(
      (await this.#mine()).map(async (kept) => {
        const right = await kept.handle.queryPermission({ mode: "read" });
        const isGone =
          right === "granted" &&
          (await kept.handle.getFile().then(
            () => false,
            () => true,
          ));
        return right === "denied" || isGone ? null : this.#keptOf(kept);
      }),
    );
    return listed.filter((one) => one !== null);
  }

  async open(id: string): Promise<OpenedDocument> {
    const kept = await this.#find(id);
    if (!kept) return { reason: "gone" };
    return answerOf(async () => {
      if (!(await isAllowed(kept.handle, "read"))) return { reason: "refused" };
      const file = await kept.handle.getFile();
      await this.#putFirst(kept, await this.#mine());
      return {
        file: {
          url: URL.createObjectURL(servedBlob(file)),
          mime: file.type || "application/octet-stream",
          size: file.size,
          name: file.name,
          document: { ...(await this.#keptOf(kept)), version: versionOf(file) },
        },
      };
    });
  }

  async save(id: string, version: string | undefined, content: Uint8Array): Promise<SavedDocument> {
    const kept = await this.#find(id);
    if (!kept) return { reason: "gone" };
    const { handle } = kept;
    return answerOf(async () => {
      if (!(await isAllowed(handle, "readwrite"))) return { reason: "refused" };
      const isSame = async () => {
        const now = versionOf(await handle.getFile());
        return version === undefined || now === version;
      };
      if (!(await isSame())) return { reason: "changed" };
      //? Writes into a file of the browser's own, which takes the place of the person's at close().
      const writing = await handle.createWritable();
      try {
        await writing.write(content as Uint8Array<ArrayBuffer>);
        if (!(await isSame())) {
          await writing.abort();
          return { reason: "changed" };
        }
        await writing.close();
      } catch (error) {
        await writing.abort().catch(() => undefined);
        throw error;
      }
      return { document: { ...(await this.#keptOf(kept)), version: versionOf(await handle.getFile()) } };
    });
  }

  async #keptOf({ id, handle }: StoredHandle): Promise<KeptDocument> {
    const writable = (await handle.queryPermission({ mode: "readwrite" })) !== "denied";
    return { id, name: handle.name, writable, lasting: true };
  }

  async #find(id: string) {
    return (await this.#mine()).find((one) => one.id === id);
  }

  /** The newest first. What came while nobody was signed in goes to who is now, and what is another person's is deleted. */
  async #mine(): Promise<StoredHandle[]> {
    const account = signedIn();
    const kept = await this.#store.all();
    if (account)
      for (const one of kept) {
        if (one.account === undefined) await this.#store.put(Object.assign(one, { account }));
        else if (one.account !== account) await this.#store.delete(one.id);
      }
    return kept.filter((one) => (one.account ?? null) === account).sort((a, b) => b.at - a.at);
  }

  async #putFirst(one: Omit<StoredHandle, "at">, [newest]: StoredHandle[]): Promise<StoredHandle> {
    const account = signedIn();
    const at = Math.max(Date.now(), (newest?.at ?? 0) + 1);
    const kept = { ...one, at, ...(account ? { account } : {}) };
    await this.#store.put(kept);
    return kept;
  }
}

export const webDocuments = new WebDocuments();
