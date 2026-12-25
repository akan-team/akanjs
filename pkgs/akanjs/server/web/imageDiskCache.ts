import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Logger } from "akanjs/common";
import { FileMemo } from "./fileMemo";

/** The folder optimized images are kept in, which the processes and pods of an app may share. */
export class ImageDiskCache {
  static readonly #digestBytes = 32;

  readonly #dir: string;
  readonly #maxBytes: number;
  readonly #logger = new Logger("ImageDiskCache");
  readonly #whole = new FileMemo<boolean>();
  #bytes: number | null = null;
  #bytesSinceListed = 0;
  #pruning: Promise<void> | null = null;

  constructor(dir: string, maxBytes: number) {
    this.#dir = dir;
    this.#maxBytes = maxBytes;
  }

  pathOf(name: string) {
    return path.join(this.#dir, path.basename(name));
  }

  // The digest turns a file cut short (a crash, a full volume) into a miss instead of a broken image.
  static #seal(data: Buffer): Buffer {
    return Buffer.concat([createHash("sha256").update(data).digest(), data]);
  }

  // A file another process pruned between the check and the read is a miss, not a failed request.
  async read(file: string): Promise<{ buffer: Buffer; etag: string } | null> {
    try {
      const entry = Bun.file(file);
      if (!(await entry.exists())) return null;
      let bytes: Promise<Buffer> | null = null;
      const read = () => (bytes ??= entry.arrayBuffer().then((data) => Buffer.from(data)));
      const isWhole = await this.#whole.of(file, async () => {
        const stored = await read();
        return ImageDiskCache.#seal(stored.subarray(ImageDiskCache.#digestBytes)).equals(stored);
      });
      if (!isWhole) return null;
      const stored = await read();
      return {
        buffer: stored.subarray(ImageDiskCache.#digestBytes),
        etag: `"${stored.toString("base64url", 0, ImageDiskCache.#digestBytes)}"`,
      };
    } catch {
      return null;
    }
  }

  async write(file: string, data: Buffer) {
    await this.#store(file, ImageDiskCache.#seal(data));
  }

  async writeText(file: string, text: string) {
    await this.#store(file, text);
  }

  // The image is already in hand: a cache that cannot be written or pruned must not fail the request.
  async #store(file: string, data: Buffer | string) {
    try {
      await this.#replaceFile(file, data);
      await this.#enforceCeiling(Buffer.byteLength(data));
    } catch (error) {
      this.#logger.warn(`Image cache write failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async #enforceCeiling(written: number) {
    if (this.#maxBytes <= 0) return;
    this.#bytesSinceListed += written;
    // Other processes write here too, so the running total is measured again every tenth of the ceiling.
    if (this.#bytes === null || this.#bytesSinceListed > this.#maxBytes * 0.1) {
      this.#bytesSinceListed = 0;
      this.#bytes = (await this.#list()).reduce((total, entry) => total + entry.size, 0);
    } else this.#bytes += written;
    if (this.#bytes <= this.#maxBytes) return;
    this.#pruning ??= this.#prune().finally(() => {
      this.#pruning = null;
    });
    await this.#pruning;
  }

  // Renamed into place, so a process sharing the folder never reads half a file.
  async #replaceFile(file: string, data: Buffer | string) {
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    await fs.mkdir(this.#dir, { recursive: true });
    try {
      await Bun.write(temporary, data);
      await fs.rename(temporary, file);
    } catch (error) {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async #list(): Promise<{ file: string; size: number; mtimeMs: number }[]> {
    const names = await fs.readdir(this.#dir).catch(() => [] as string[]);
    const entries = await Promise.all(
      names.map(async (name) => {
        const file = path.join(this.#dir, name);
        const stat = await fs.stat(file).catch(() => null);
        return stat?.isFile() ? { file, size: stat.size, mtimeMs: stat.mtimeMs } : null;
      }),
    );
    return entries.filter((entry) => entry !== null);
  }

  //? Oldest written first, down to 80% so the next write does not prune again; a read does not refresh an entry.
  async #prune() {
    const entries = (await this.#list()).sort((a, b) => a.mtimeMs - b.mtimeMs);
    let total = entries.reduce((sum, entry) => sum + entry.size, 0);
    for (const entry of entries) {
      if (total <= this.#maxBytes * 0.8) break;
      await fs.rm(entry.file, { force: true });
      total -= entry.size;
    }
    this.#bytes = total;
  }
}
