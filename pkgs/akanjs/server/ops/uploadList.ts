import { createHash } from "node:crypto";
import { createReadStream, type Stats } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { getEnv } from "../../base/baseEnv";
import { errorCodeOf } from "../../common/errorCodeOf";
import { SnapshotRestoreError } from "./snapshotRestoreError";

export interface UploadFolders {
  public: string;
  private: string;
}

export interface ListedUpload {
  access: keyof UploadFolders;
  path: string;
  /** `null` for a file or folder the server may not read. */
  size: number | null;
  /** `null` as well for a file that no backup had the time to read yet. */
  sha256: string | null;
}

export interface UploadHasher {
  of(name: string, file: string, stats: Stats): Promise<{ size: number; sha256: string | null }>;
}

export interface CheckedUpload extends ListedUpload {
  state: "here" | "missing" | "changed";
}

export class UploadList {
  static readonly #accesses = ["public", "private"] as const;
  static readonly #partDir = ".uploading";

  static folders(live: { root?: unknown; privateRoot?: unknown } = {}): UploadFolders {
    const base = path.resolve(process.env.AKAN_WORKSPACE_ROOT ?? ".", "local", getEnv().appName);
    return {
      public: path.resolve(typeof live.root === "string" ? live.root : path.join(base, "backend")),
      private: path.resolve(
        typeof live.privateRoot === "string" ? live.privateRoot : path.join(base, "server-private"),
      ),
    };
  }

  static ofServer(getAdaptor: (refName: string) => unknown): UploadFolders {
    try {
      return UploadList.folders(getAdaptor("blobStorage") as { root?: unknown; privateRoot?: unknown });
    } catch {
      return UploadList.folders();
    }
  }

  static async exists(folders: UploadFolders) {
    const found = await Promise.all(
      UploadList.#accesses.map(async (access) => (await stat(folders[access]).catch(() => null))?.isDirectory()),
    );
    return found.some(Boolean);
  }

  static async *read(folders: UploadFolders, hashes: UploadHasher): AsyncGenerator<ListedUpload> {
    for (const access of UploadList.#accesses) yield* UploadList.#walk(access, folders[access], "", [], hashes);
  }

  static async *#walk(
    access: ListedUpload["access"],
    root: string,
    dir: string,
    above: string[],
    hashes: UploadHasher,
  ): AsyncGenerator<ListedUpload> {
    const unread = { access, path: dir, size: null, sha256: null };
    const real = await realpath(path.join(root, dir)).catch(() => null);
    //? A link back to a folder above it would be walked without end.
    if (!real || above.includes(real)) return;
    const names = await readdir(real).catch((error: unknown) => (errorCodeOf(error) === "ENOENT" ? [] : null));
    if (!names) {
      yield unread;
      return;
    }
    for (const name of names.sort()) {
      if (name === UploadList.#partDir) continue;
      const key = dir ? `${dir}/${name}` : name;
      const found = await stat(path.join(root, key)).catch(() => null);
      if (found?.isDirectory()) yield* UploadList.#walk(access, root, key, [...above, real], hashes);
      else if (found?.isFile()) {
        try {
          yield { access, path: key, ...(await hashes.of(`${access}/${key}`, path.join(root, key), found)) };
        } catch (error) {
          //? Deleted since its folder was read.
          if (errorCodeOf(error) !== "ENOENT") yield { ...unread, path: key };
        }
      }
    }
  }

  static async *check(
    list: AsyncIterable<ListedUpload>,
    folders: UploadFolders,
    { content = false }: { content?: boolean } = {},
  ): AsyncGenerator<CheckedUpload> {
    for await (const upload of list)
      yield { ...upload, state: await UploadList.#stateOf(upload, UploadList.#fileOf(upload, folders), content) };
  }

  static async #stateOf(upload: ListedUpload, file: string, content: boolean): Promise<CheckedUpload["state"]> {
    const found = await stat(file).catch(() => null);
    if (!found) return "missing";
    if (upload.size === null) return "here";
    if (!found.isFile() || found.size !== upload.size) return "changed";
    if (!content || upload.sha256 === null) return "here";
    const now = await UploadList.#digest(file).catch(() => null);
    return now?.sha256 === upload.sha256 ? "here" : "changed";
  }

  //? Security: a list is as easy to forge as the manifest beside it, and must not name a file outside the uploads.
  static #fileOf({ access, path: key }: ListedUpload, folders: UploadFolders) {
    const root = UploadList.#accesses.includes(access) ? folders[access] : null;
    const file = root === null ? null : path.resolve(root, String(key));
    if (root === null || file === null || (file !== root && !file.startsWith(`${root}${path.sep}`)))
      throw new SnapshotRestoreError("invalidManifest", "The list of uploads names a file outside the upload folders");
    return file;
  }

  static async #digest(file: string) {
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) {
      hash.update(chunk as Buffer);
      size += (chunk as Buffer).length;
    }
    return { size, sha256: hash.digest("hex") };
  }
}
