import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { BackupScene } from "./backupScene.fixture";
import { UploadHashes } from "./uploadHashes";
import { UploadIndex } from "./uploadIndex";
import type { ListedUpload } from "./uploadList";

let scene: BackupScene;
beforeEach(() => {
  scene = new BackupScene();
});
afterEach(() => scene.close());

const sha256 = (value: string) => new Bun.CryptoHasher("sha256").update(value).digest("hex");
const list = async (until?: number) => {
  const { root: dir, main, uploads: folders } = scene;
  const written = await UploadIndex.write({ id: "s1", dir, main, folders, encryptor: null, until });
  const rows = gunzipSync(readFileSync(path.join(dir, "uploads.jsonl.gz")))
    .toString()
    .trim()
    .split("\n");
  const hashes = rows.map((row) => (JSON.parse(row) as ListedUpload).sha256);
  return { hashes, hashed: written?.uploads.hashed, count: written?.uploads.count };
};

describe("the hashes of the uploads", () => {
  test("are left out when there is no time, and are made by the next list that has some", async () => {
    expect(await list(0)).toEqual({ hashes: [null, null], hashed: 0, count: 2 });
    const whole = [sha256("picture a"), sha256("a contract")];
    expect((await list()).hashes).toEqual(whole);
    expect((await list(0)).hashes).toEqual(whole);
  });

  test("are made anew for a file that changed, and forgotten for one that is gone", async () => {
    await list();
    scene.upload("public", "images/a.jpg", "picture z");
    expect((await list(0)).hashes).toEqual([null, sha256("a contract")]);
    expect((await list()).hashes).toEqual([sha256("picture z"), sha256("a contract")]);
  });

  test("survive a store that is damaged, as it only saves reading", async () => {
    writeFileSync(`${scene.main}${UploadHashes.suffix}`, "no database at all, but a file of some length ".repeat(100));
    expect((await list()).hashed).toBe(2);
  });

  test("cost no upload when their store takes no more, and are looked up there all the same", async () => {
    await list();
    const store = new Database(`${scene.main}${UploadHashes.suffix}`);
    store.run("CREATE TRIGGER full BEFORE INSERT ON upload BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    store.close();
    expect((await list(0)).hashes).toEqual([sha256("picture a"), sha256("a contract")]);
    for (let n = 0; n < 1_100; n++) scene.upload("public", `many/${n}.txt`, `upload ${n}`);
    const { hashes, hashed, count } = await list();
    expect([hashed, count, hashes.filter((hash) => hash === null).length]).toEqual([1_102, 1_102, 0]);
  });

  test("are made without a store where none can be opened", async () => {
    mkdirSync(`${scene.main}${UploadHashes.suffix}`);
    expect((await list()).hashed).toBe(2);
  });

  test("pass over a file that will not be read in time rather than spend all of it there", async () => {
    scene.upload("public", "images/huge.mp4", "x".repeat(3 * 1024 * 1024));
    let clock = 0;
    const now = spyOn(performance, "now").mockImplementation(() => (clock += 2_500));
    try {
      const { hashes } = await list(Date.now() + 60_000);
      expect(hashes[1]).toBeNull();
    } finally {
      now.mockRestore();
    }
  });
});
