import path from "node:path";
import { S3Client } from "bun";
import { errorCodeOf } from "../../common/errorCodeOf";
import { errorMessageOf } from "../../common/errorMessageOf";
import { BackupError } from "./backupError";
import { BackupId } from "./backupId";
import { type BackupCopy, BackupProof, type BackupTarget } from "./backupTarget";
import { SnapshotPack } from "./snapshotPack";
import { SqliteSnapshot } from "./sqliteSnapshot";

export interface BucketAddress {
  bucket: string;
  prefix: string;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class BucketTarget implements BackupTarget {
  static readonly #attempts = 3;
  static readonly #retryMs = 2_000;
  static readonly #refusals = ["AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "NoSuchBucket"];
  readonly place: string;
  readonly #s3: S3Client;
  readonly #root: string;
  readonly #secrets: string[];

  constructor({ bucket, prefix, endpoint, region, accessKeyId, secretAccessKey }: BucketAddress, scope: string) {
    this.#root = [prefix, scope].filter(Boolean).join("/");
    this.place = `s3://${bucket}/${this.#root}`;
    this.#s3 = new S3Client({ bucket, endpoint, region, accessKeyId, secretAccessKey });
    this.#secrets = [secretAccessKey, accessKeyId];
  }

  async ids() {
    const { whole } = await this.#listed();
    return BackupId.sorted(whole);
  }

  async unfinished() {
    const { objects, whole } = await this.#listed();
    return BackupId.sorted([...objects.keys()].filter((id) => !whole.has(id)));
  }

  //* The manifest goes last: a backup whose manifest is there has every file it names.
  async store({ id, dir, manifest }: BackupCopy) {
    for (const { name, uploadSha256 } of SnapshotPack.filesOf(manifest))
      await this.#put(id, dir, name, uploadSha256, "application/octet-stream");
    const manifestSha256 = new Bun.CryptoHasher("sha256")
      .update(await Bun.file(path.join(dir, SqliteSnapshot.manifestName)).bytes())
      .digest("hex");
    await this.#put(id, dir, SqliteSnapshot.manifestName, manifestSha256, "application/json");
  }

  async remove(id: string) {
    const { objects } = await this.#listed(id);
    const names = objects.get(id) ?? [];
    const manifestFirst = names.sort(
      (a, b) => Number(b === SqliteSnapshot.manifestName) - Number(a === SqliteSnapshot.manifestName),
    );
    for (const name of manifestFirst)
      await this.#told(`remove ${name}`, async () => await this.#s3.delete(this.#keyOf(id, name)));
  }

  async #put(id: string, dir: string, name: string, sha256: string, type: string) {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.#told(`store ${name}`, async () => {
          await this.#s3.write(this.#keyOf(id, name), Bun.file(path.join(dir, name)), { type });
        });
        await this.#told(`read ${name} back`, async () => {
          await BackupProof.file(name, sha256, this.place, () => this.#s3.file(this.#keyOf(id, name)).stream());
        });
        return;
      } catch (error) {
        const isRefused = error instanceof BackupError && error.code === "targetRefused";
        if (isRefused || attempt >= BucketTarget.#attempts) throw error;
        await Bun.sleep(BucketTarget.#retryMs * attempt);
      }
    }
  }

  async #listed(id = "") {
    const objects = new Map<string, string[]>();
    let continuationToken: string | undefined;
    do {
      const page = await this.#told(
        "list the backups",
        async () => await this.#s3.list({ prefix: `${this.#root}/${id}`, continuationToken }),
      );
      for (const { key } of page.contents ?? []) {
        const [owner = "", name = ""] = key.slice(this.#root.length + 1).split("/");
        if (name && BackupId.timeOf(owner)) objects.set(owner, [...(objects.get(owner) ?? []), name]);
      }
      continuationToken = page.isTruncated ? page.nextContinuationToken : undefined;
    } while (continuationToken);
    const whole = new Set(
      [...objects].flatMap(([id, names]) => (names.includes(SqliteSnapshot.manifestName) ? [id] : [])),
    );
    return { objects, whole };
  }

  #keyOf(id: string, name: string) {
    return `${this.#root}/${id}/${name}`;
  }

  //? Security: a store's own words reach the log, and some name the key they refuse.
  async #told<T>(what: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof BackupError) throw error;
      const code = errorCodeOf(error);
      const reason = [code, errorMessageOf(error)].filter(Boolean).join(": ");
      const safe = this.#secrets.reduce((text, secret) => text.replaceAll(secret, "…"), reason);
      const isRefusal = !!code && BucketTarget.#refusals.includes(code);
      throw new BackupError(isRefusal ? "targetRefused" : "targetFailed", `${this.place} did not ${what}: ${safe}`);
    }
  }
}
