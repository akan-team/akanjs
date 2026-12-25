import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { type Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { PackedFile, SnapshotManifest } from "./snapshotTypes";
import type { SnapshotEncryptor } from "./sqliteSnapshot";

export class SnapshotPack {
  static meter() {
    const hash = createHash("sha256");
    let bytes = 0;
    const stream = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        bytes += chunk.length;
        callback(null, chunk);
      },
    });
    return { stream, bytes: () => bytes, sha256: () => hash.digest("hex") };
  }

  static async write(
    source: Readable,
    dir: string,
    baseName: string,
    { encryptor, fileMode }: { encryptor: SnapshotEncryptor | null; fileMode: number },
  ): Promise<PackedFile> {
    const name = `${baseName}.gz${encryptor?.extension ?? ""}`;
    const plain = SnapshotPack.meter();
    const packed = SnapshotPack.meter();
    const stages: NodeJS.ReadWriteStream[] = [plain.stream, createGzip()];
    if (encryptor) stages.push(encryptor.transform());
    stages.push(packed.stream);
    await pipeline([source, ...stages, createWriteStream(path.join(dir, name), { mode: fileMode })]);
    await SnapshotPack.sync(path.join(dir, name));
    return {
      name,
      sizeBytes: plain.bytes(),
      sha256: plain.sha256(),
      encoding: "gzip",
      uploadBytes: packed.bytes(),
      uploadSha256: packed.sha256(),
    };
  }

  static filesOf({ files, uploads }: SnapshotManifest): PackedFile[] {
    return uploads ? [...files, uploads] : files;
  }

  //? Windows flushes only a file open for writing, and a snapshot may be made read-only.
  static async sync(file: string) {
    const handle = await open(file, process.platform === "win32" ? "r+" : "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}
