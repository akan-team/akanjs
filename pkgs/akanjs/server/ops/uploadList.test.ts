import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, type Stats, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { gunzipSync, gzipSync } from "node:zlib";
import { AgeEncryption } from "./ageEncryption";
import { BackupScene } from "./backupScene.fixture";
import { opsOutput } from "./opsOutput.fixture";
import type { SnapshotManifest, SnapshotUploads } from "./snapshotTypes";
import { UploadIndex } from "./uploadIndex";
import { type ListedUpload, UploadList } from "./uploadList";

const sha256 = (value: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(value).digest("hex");

const unread = { of: async (_name: string, _file: string, { size }: Stats) => ({ size, sha256: null }) };

let scene: BackupScene;

const snapshot = async (id: string, ...more: string[]) => {
  const { out } = await opsOutput("snapshot", "--id", id, "--db", scene.main, "--json", ...more);
  return JSON.parse(out) as {
    manifest: SnapshotManifest;
    manifestPath: string;
    dir: string;
    uploads: SnapshotUploads | null;
  };
};

beforeEach(() => {
  scene = new BackupScene();
});
afterEach(() => scene.close());

describe("the uploads of a snapshot", () => {
  test("are listed beside the database when asked for, each with its size and hash", async () => {
    scene.upload("public", ".uploading/half", "half a file");
    const { manifest, dir, uploads } = await snapshot("s1", "--uploads");
    expect(uploads).toMatchObject({ id: "s1", name: "uploads.jsonl.gz", count: 2, hashed: 2, totalBytes: 19 });
    expect(JSON.parse(readFileSync(path.join(dir, "uploads.json"), "utf8"))).toEqual(uploads);
    expect(manifest).not.toHaveProperty("uploads");
    const packed = readFileSync(path.join(dir, uploads?.name ?? ""));
    const list = gunzipSync(packed);
    expect([sha256(packed), sha256(list)]).toEqual([uploads?.uploadSha256 ?? "", uploads?.sha256 ?? ""]);
    expect(
      list
        .toString()
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as ListedUpload),
    ).toEqual([
      { access: "public", path: "images/a.jpg", size: 9, sha256: sha256("picture a") },
      { access: "private", path: "private/contract.pdf", size: 10, sha256: sha256("a contract") },
    ]);
  });

  test("stay out of a snapshot nobody asked to list them, and of one whose app has no upload folder", async () => {
    expect((await snapshot("s1")).uploads).toBeNull();
    rmSync(path.join(scene.root, "local"), { recursive: true });
    const { uploads, dir } = await snapshot("s2", "--uploads");
    expect([uploads, readdirSync(dir).sort()]).toEqual([null, ["manifest.json", "shop-main.db.gz"]]);
  });

  test("leave no half list beside the database when the disk fills up", async () => {
    const { dir } = await snapshot("s1");
    const transform = () =>
      new Transform({
        transform: (chunk, _encoding, callback) => callback(null, chunk),
        flush: (callback) => callback(Object.assign(new Error("no space left on device"), { code: "ENOSPC" })),
      });
    const encryptor = { encryption: { format: "age" as const, recipients: [] }, extension: ".age", transform };
    const written = UploadIndex.write({ id: "s1", dir, main: scene.main, folders: scene.uploads, encryptor });
    expect(await written.catch((error: Error) => error.message)).toBe("no space left on device");
    expect(readdirSync(dir).sort()).toEqual(["manifest.json", "shop-main.db.gz"]);
  });

  test("are named by nobody who has no key, as a file's name may say who it is about", async () => {
    const { recipient, identity } = AgeEncryption.generateIdentity();
    process.env.AKAN_BACKUP_RECIPIENT = recipient;
    const { dir, manifestPath, uploads } = await snapshot("s1", "--uploads");
    expect(uploads?.name).toBe("uploads.jsonl.gz.age");
    for (const file of [manifestPath, path.join(dir, "uploads.json"), `${scene.main}.upload-hashes`])
      expect(readFileSync(file).includes("contract")).toBe(false);
    expect(readFileSync(path.join(dir, "uploads.jsonl.gz.age")).includes("contract")).toBe(false);
    const key = path.join(scene.root, "key.txt");
    writeFileSync(key, `${identity}\n`);
    expect(await opsOutput("uploads", manifestPath, "--identity", key)).toMatchObject({
      code: 0,
      out: "uploads: 2 of 2 are here\n",
    });
  });

  test("are walked once through a folder that is a link, and not for ever through a link back", async () => {
    const elsewhere = path.join(scene.root, "disk2");
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, "b.jpg"), "picture b");
    symlinkSync(elsewhere, path.join(scene.uploads.public, "more"));
    symlinkSync(scene.uploads.public, path.join(elsewhere, "back"));
    const listed = await Array.fromAsync(UploadList.read(scene.uploads, unread));
    expect(listed.map((upload) => upload.path)).toEqual(["images/a.jpg", "more/b.jpg", "private/contract.pdf"]);
  });
});

describe("a restore", () => {
  const restore = async (manifestPath: string, ...more: string[]) =>
    await opsOutput("restore", manifestPath, "--db", scene.main, "--force", ...more);

  test("names the uploads that are missing or of another size, after its own line", async () => {
    scene.upload("public", "images/c.jpg", "picture c");
    const { manifestPath } = await snapshot("s1", "--uploads");
    rmSync(path.join(scene.uploads.private, "private/contract.pdf"));
    scene.upload("public", "images/c.jpg", "picture c, cut o");
    const { code, out } = await restore(manifestPath);
    const [from, restored, ...lines] = out
      .trim()
      .split("\n")
      .filter((line) => !line.startsWith("moved "));
    expect(code).toBe(0);
    expect(from).toStartWith("from shop, main, ");
    expect(restored).toStartWith(`restored main → ${scene.main}`);
    expect(lines).toEqual([
      "uploads: 1 of 3 are here, 1 missing, 1 of other size",
      `changed ${path.join(scene.uploads.public, "images/c.jpg")}`,
      `missing ${path.join(scene.uploads.private, "private/contract.pdf")}`,
      expect.stringContaining("Only their sizes were compared"),
    ]);
  });

  test("does not call an upload of the same size right, but names what reads it", async () => {
    const { manifestPath } = await snapshot("s1", "--uploads");
    scene.upload("public", "images/a.jpg", "picture z");
    const { out } = await restore(manifestPath);
    expect(out).toEndWith(
      `uploads: 2 of 2 are here\nOnly their sizes were compared; this reads them all and names every one that differs: bun main.js ops uploads ${manifestPath}\n`,
    );
  });

  test("says where the uploads go when none is here yet", async () => {
    const { manifestPath } = await snapshot("s1", "--uploads");
    rmSync(path.join(scene.root, "local"), { recursive: true });
    const { out } = await restore(manifestPath);
    expect(out).toContain("uploads: 0 of 2 are here, 2 missing\n");
    expect(out).toContain(`copy them to ${scene.uploads.public} and ${scene.uploads.private}, then run`);
    expect(out).not.toContain("a.jpg");
  });

  test("of an older snapshot says that it has no list, and is done all the same", async () => {
    const { manifestPath } = await snapshot("s1");
    expect(await restore(manifestPath)).toMatchObject({ code: 0 });
    expect((await restore(manifestPath)).out).toContain("uploads: this snapshot has no list of them");
  });

  test("stands even where the list cannot be read", async () => {
    const { manifestPath, dir } = await snapshot("s1", "--uploads");
    writeFileSync(path.join(dir, "uploads.jsonl.gz"), gzipSync("{}"));
    const { code, out } = await restore(manifestPath);
    expect(code).toBe(0);
    expect(out).toContain("restored main");
    expect(out).toContain("uploads: their list could not be read: uploads.jsonl.gz does not match");
  });
});

describe("ops uploads", () => {
  test("reads every file, so one of the same size and other content is found, and answers 1", async () => {
    const { manifestPath } = await snapshot("s1", "--uploads");
    expect(await opsOutput("uploads", manifestPath)).toMatchObject({ code: 0, out: "uploads: 2 of 2 are here\n" });
    const file = scene.upload("public", "images/a.jpg", "picture z");
    expect(await opsOutput("uploads", manifestPath)).toMatchObject({
      code: 1,
      out: `changed ${file}\nuploads: 1 of 2 are here, 1 of other content\n`,
    });
  });

  //? Windows takes no control character in a file's name.
  test.skipIf(process.platform === "win32")("prints no escape sequence out of a file's name", async () => {
    const file = scene.upload("public", "red\u001b[31m.jpg", "x");
    const { manifestPath } = await snapshot("s1", "--uploads");
    rmSync(file);
    const { out } = await opsOutput("uploads", manifestPath);
    expect(out).toContain("red");
    expect(out).not.toContain("\u001b");
  });

  test("refuses a list that names a file outside the upload folders", async () => {
    const { manifestPath, dir, uploads: listed } = await snapshot("s1", "--uploads");
    const list = `${JSON.stringify({ access: "public", path: "../../../etc/passwd", size: 1, sha256: "x" })}\n`;
    const packed = gzipSync(list);
    writeFileSync(path.join(dir, "uploads.jsonl.gz"), packed);
    const uploads = { ...listed, sha256: sha256(list), uploadSha256: sha256(packed) };
    writeFileSync(path.join(dir, "uploads.json"), JSON.stringify(uploads));
    expect(await opsOutput("uploads", manifestPath)).toMatchObject({
      code: 1,
      err: "ops uploads: The list of uploads names a file outside the upload folders\n",
    });
  });
});
