import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BackupScene } from "./backupScene.fixture";
import { opsOutput } from "./opsOutput.fixture";
import { SqliteSnapshot } from "./sqliteSnapshot";
import { UploadList } from "./uploadList";

let scene: BackupScene;
let usb: string;

beforeEach(() => {
  scene = new BackupScene({ AKAN_BACKUP_KEEP: "1" });
  usb = path.join(scene.root, "usb");
  mkdirSync(usb);
  process.env.AKAN_BACKUP_TARGET = usb;
});
afterEach(() => scene.close());

const serverAt = (name: string) => {
  cpSync(path.dirname(scene.main), path.join(scene.root, name, "sqlite"), { recursive: true });
  return path.join(scene.root, name, "sqlite", "shop-main.db");
};
const backUp = async (main = scene.main) => {
  const { code, out, err } = await opsOutput("backup", "--db", main);
  expect({ code, err }).toMatchObject({ code: 0 });
  return { out, err };
};
/** Every whole copy at the target, as `<folder>/<id>`. */
const copies = () =>
  readdirSync(usb).flatMap((folder) =>
    readdirSync(path.join(usb, folder))
      .filter((id) => existsSync(path.join(usb, folder, id, SqliteSnapshot.manifestName)))
      .map((id) => `${folder}/${id}`),
  );

describe("the backups of servers that share a target", () => {
  test("stay each server's own, though all have the same app, environment and settings", async () => {
    const servers = ["one", "two", "three"].map(serverAt);
    for (const main of servers) await backUp(main);
    const first = copies();
    expect(first).toHaveLength(3);
    for (const main of servers) await backUp(main);
    expect(copies()).toHaveLength(3);
    expect(copies().some((copy) => first.includes(copy))).toBe(false);
  });

  test("are not touched by a restored copy that was started with the same settings", async () => {
    await backUp();
    const [real] = copies();
    const drill = path.join(scene.root, "drill", "sqlite", "shop-main.db");
    const manifest = path.join(usb, real ?? "", SqliteSnapshot.manifestName);
    expect((await opsOutput("restore", manifest, "--db", drill, "--force")).code).toBe(0);
    await backUp(drill);
    await backUp(drill);
    expect(copies()).toContain(real ?? "");
    expect(copies()).toHaveLength(2);
  });

  test("stay after a restore of the server itself, which says where they are and begins a new folder", async () => {
    await backUp();
    const [real = ""] = copies();
    process.env.AKAN_BACKUP_SCHEDULE = "0 3 * * *";
    const manifest = path.join(usb, real, SqliteSnapshot.manifestName);
    const { code, out } = await opsOutput("restore", manifest, "--db", scene.main, "--force");
    expect(code).toBe(0);
    expect(out).toContain(`the 1 older at ${path.join(usb, path.dirname(real))} stay until somebody removes them`);
    expect(out).toContain("AKAN_BACKUP_SCHEDULE is set, so this copy backs itself up");
    process.env.AKAN_PREVIEW = "1";
    expect((await opsOutput("restore", manifest, "--db", scene.main, "--force")).out).not.toContain("backs itself up");
    for (let run = 0; run < 2; run++) await backUp();
    expect(copies()).toHaveLength(2);
    expect(copies()).toContain(real);
  });

  test("stay as well when the restore replaces a database file that is gone", async () => {
    await backUp();
    const [real = ""] = copies();
    rmSync(scene.main);
    const manifest = path.join(usb, real, SqliteSnapshot.manifestName);
    const { out } = await opsOutput("restore", manifest, "--db", scene.main, "--force");
    expect(out).toContain("stay until somebody removes them");
    await backUp();
    expect(copies()).toHaveLength(2);
  });

  test("are not touched by a copy of the server's whole folder either", async () => {
    await backUp();
    const [real] = copies();
    await backUp(serverAt("clone"));
    expect(copies()).toContain(real ?? "");
    expect(copies()).toHaveLength(2);
  });

  test("part ways where a copied volume runs under the path of the first, at the backup after the copy", async () => {
    process.env.AKAN_BACKUP_KEEP = "7";
    await backUp();
    const file = `${scene.main}.backups.jsonl`;
    const views = { original: readFileSync(file), copy: readFileSync(file) };
    const backUpAs = async (server: keyof typeof views) => {
      writeFileSync(file, views[server]);
      const { err } = await backUp();
      views[server] = readFileSync(file);
      return err.includes("backups this server knows nothing of");
    };
    expect(await backUpAs("copy")).toBe(false);
    expect([await backUpAs("original"), await backUpAs("copy")]).toEqual([true, true]);
    process.env.AKAN_BACKUP_KEEP = "1";
    expect([await backUpAs("original"), await backUpAs("copy")]).toEqual([false, false]);
    expect(readdirSync(usb)).toHaveLength(3);
    expect(copies()).toHaveLength(6);
  });
});

describe("the uploads of a scheduled backup", () => {
  test("are looked at only once the database is safe at the target", async () => {
    const read = spyOn(UploadList, "read").mockImplementation(() => {
      expect(copies()).toHaveLength(1);
      throw new Error("the uploads cannot be read");
    });
    try {
      const { code, out } = await opsOutput("backup", "--db", scene.main);
      expect(read).toHaveBeenCalled();
      expect([code, copies().length]).toEqual([0, 1]);
      expect(out).toContain("read back whole");
    } finally {
      read.mockRestore();
    }
  });
});
