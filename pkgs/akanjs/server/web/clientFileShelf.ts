import { dayjs } from "akanjs/base";
import type { CacheAdaptor } from "akanjs/service";
import type { BuiltFile } from "./builtFiles";
import type { ClientFileSeal } from "./clientFileSeal";

export interface AnnouncedVersion {
  version: string;
  names: string[];
  bytes: number;
  /** When one of its servers last put it here. */
  at: number;
}

type FileHead = Pick<BuiltFile, "name" | "type" | "size" | "modified" | "encoding"> & { version: string };

export interface ShelvedFile extends FileHead {
  content: Uint8Array<ArrayBuffer>;
}

type RefusedFile = Pick<FileHead, "version" | "name">;

export type ShelfCache = Pick<CacheAdaptor, "get" | "set" | "delete" | "hset" | "hentries" | "hdelete">;

/** The client files of the versions of an app that run now or ran lately, in the cache they share. */
export class ClientFileShelf {
  static readonly #topic = "clientFiles";
  static readonly #versions = "versions";
  //* A day after the last server of a version has stopped, which puts its files here again every hour.
  static readonly #keptMs = 25 * 60 * 60 * 1000;
  static readonly #atOnce = 16;
  readonly #cache: ShelfCache;
  readonly #seal: ClientFileSeal;
  readonly #onRefused: (file?: RefusedFile) => void;

  constructor(cache: ShelfCache, seal: ClientFileSeal, onRefused: (file?: RefusedFile) => void) {
    this.#cache = cache;
    this.#seal = seal;
    this.#onRefused = onRefused;
  }

  /** The last put here first. */
  async versions(): Promise<AnnouncedVersion[]> {
    const entries = await this.#cache.hentries(ClientFileShelf.#topic, ClientFileShelf.#versions);
    const versions = entries.flatMap(([version, sealed]) => {
      const head = this.#seal.open<AnnouncedVersion>("version", sealed)?.head;
      if (head?.version === version) return [head];
      this.#onRefused();
      return [];
    });
    return versions.sort((a, b) => b.at - a.at);
  }

  /** Announced once all of its files are here. */
  async put(version: string, files: BuiltFile[], isStopped: () => boolean): Promise<AnnouncedVersion | null> {
    const expireAt = dayjs().add(ClientFileShelf.#keptMs, "ms");
    for (let from = 0; from < files.length; from += ClientFileShelf.#atOnce) {
      if (isStopped()) return null;
      await Promise.all(
        files.slice(from, from + ClientFileShelf.#atOnce).map(async (file) => {
          const { name, type, size, modified, encoding, heldAt } = file;
          const head: FileHead = { version, name, type, size, modified, encoding };
          const sealed = this.#seal.seal("file", head, await Bun.file(heldAt).bytes());
          await this.#cache.set(ClientFileShelf.#topic, ClientFileShelf.#keyOf(version, name), sealed, { expireAt });
        }),
      );
    }
    const bytes = files.reduce((sum, { heldBytes }) => sum + heldBytes, 0);
    const announced = { version, names: files.map(({ name }) => name), bytes, at: Date.now() };
    const sealed = this.#seal.seal("version", announced);
    await this.#cache.hset(ClientFileShelf.#topic, ClientFileShelf.#versions, version, sealed, { expireAt });
    return announced;
  }

  async read(version: string, name: string): Promise<ShelvedFile | null> {
    const sealed = await this.#cache.get(ClientFileShelf.#topic, ClientFileShelf.#keyOf(version, name));
    if (sealed === undefined) return null;
    const opened = this.#seal.open<FileHead>("file", sealed);
    if (opened?.head.version === version && opened.head.name === name)
      return { ...opened.head, content: opened.content };
    this.#onRefused({ version, name });
    return null;
  }

  async drop({ version, names }: AnnouncedVersion) {
    await this.#cache.hdelete(ClientFileShelf.#topic, ClientFileShelf.#versions, version);
    for (let from = 0; from < names.length; from += ClientFileShelf.#atOnce)
      await Promise.all(
        names
          .slice(from, from + ClientFileShelf.#atOnce)
          .map((name) => this.#cache.delete(ClientFileShelf.#topic, ClientFileShelf.#keyOf(version, name))),
      );
  }

  static #keyOf(version: string, name: string) {
    return `${version}:${name}`;
  }
}
