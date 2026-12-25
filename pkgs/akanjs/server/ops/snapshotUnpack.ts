import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { errorCodeOf } from "../../common/errorCodeOf";
import { SnapshotPack } from "./snapshotPack";
import type { SnapshotDecryptor } from "./snapshotRestore";
import { SnapshotRestoreError } from "./snapshotRestoreError";
import type { PackedFile, SnapshotEncryption } from "./snapshotTypes";
import type { ListedUpload } from "./uploadList";

export class SnapshotUnpack {
  static async open(
    file: PackedFile,
    dir: string,
    encryption: SnapshotEncryption | null,
    decryptor: SnapshotDecryptor | null,
  ) {
    const decryptedName = encryption ? file.name.replace(/\.age$/, "") : null;
    //* An operator who already ran `age -d -o <name without .age>` restores without handing the identity to the app.
    const predecrypted = decryptedName && !decryptor ? path.join(dir, decryptedName) : null;
    if (predecrypted && !existsSync(predecrypted))
      throw new SnapshotRestoreError(
        "encryptedFile",
        `${file.name} is encrypted; pass --identity or run age -d -o ${decryptedName} first`,
      );
    const input = predecrypted ?? path.join(dir, file.name);
    if (!existsSync(input)) throw new SnapshotRestoreError("fileMissing", `Snapshot file missing: ${input}`);
    if (!predecrypted && (await SnapshotUnpack.#sha256(input)) !== file.uploadSha256)
      throw new SnapshotRestoreError("checksumMismatch", `${file.name} does not match its manifest checksum`);
    const stages: NodeJS.ReadWriteStream[] = [];
    if (encryption && decryptor) stages.push(decryptor.transform());
    stages.push(createGunzip());
    return { input, stages };
  }

  static async *uploads(
    file: PackedFile,
    dir: string,
    encryption: SnapshotEncryption | null,
    decryptor: SnapshotDecryptor | null,
  ): AsyncGenerator<ListedUpload> {
    SnapshotUnpack.assertBeside(file);
    const { input, stages } = await SnapshotUnpack.open(file, dir, encryption, decryptor);
    const plain = SnapshotPack.meter();
    const out = new PassThrough();
    const unpacked = pipeline([createReadStream(input), ...stages, plain.stream, out]);
    unpacked.catch(() => undefined);
    const decoder = new TextDecoder();
    let rest = "";
    try {
      for await (const chunk of out) {
        const lines = `${rest}${decoder.decode(chunk as Buffer, { stream: true })}`.split("\n");
        rest = lines.pop() ?? "";
        for (const line of lines) yield JSON.parse(line) as ListedUpload;
      }
      await unpacked;
    } catch (error) {
      throw SnapshotUnpack.told(error, encryption);
    } finally {
      out.destroy();
    }
    if (rest || plain.sha256() !== file.sha256)
      throw new SnapshotRestoreError(
        "checksumMismatch",
        `${file.name} decompressed to different bytes than the snapshot recorded`,
      );
  }

  static told(error: unknown, encryption: SnapshotEncryption | null) {
    if (errorCodeOf(error) !== "noMatchingIdentity" || !encryption) return error;
    //? A post-quantum recipient has some 2,000 characters, and a manifest can be forged to hold anything.
    const keys = encryption.recipients.map(
      (key) =>
        `${String(key)
          .slice(0, 24)
          .replace(/[^a-z0-9]/g, "?")}…`,
    );
    return new SnapshotRestoreError(
      "wrongKey",
      `the identity given does not open this backup, which is sealed to ${keys.join(" and ")}`,
    );
  }

  static assertBeside(file: PackedFile) {
    const name = String(file.name);
    if (!name || name === "." || name === ".." || path.basename(name) !== name)
      throw new SnapshotRestoreError("invalidManifest", `Snapshot file "${name}" must name a file beside the manifest`);
  }

  static async #sha256(file: string) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest("hex");
  }
}
