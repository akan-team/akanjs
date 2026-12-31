import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import { SqliteDatabase } from "./database.adaptor";
import { DirectoryNotWritableError } from "./directoryNotWritableError";
import { SolidDatabase } from "./solidDatabase";
import { getSolidConfig } from "./solidSqlite";
import { BlobStorage } from "./storage.adaptor";

const uid = process.getuid?.();
const changedIn = (message: string) => [
  ...new Set(
    [...message.matchAll(/(?:chown -R \S+|chmod \S+|install -d -o \S+ -g \S+) ([^\s`']+)/g)].map(([, dir]) => dir),
  ),
];
const refusedFor = async (run: () => unknown) => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  return null;
};

test("names the directory, its owner, the server's uid and the chown that fixes a volume root left", () => {
  const error = new DirectoryNotWritableError("/workspace/sqlite", 0, 1000, 1000);
  expect(error.code).toBe("directoryNotWritable");
  expect(error.message).toContain("runs as uid 1000 and cannot write /workspace/sqlite, which uid 0 owns");
  expect(error.message).toContain("docker compose run --rm -u 0 <service> chown -R 1000:1000 /workspace/sqlite");
  expect(error.message).toContain("volumePermissions.enabled");
});

test("a folder still to be made is made by the command and given to the server, and no folder above it is", () => {
  for (const [asked, stopped] of [
    ["/data/sqlite", "/"],
    ["/srv/shop/data/sqlite", "/srv"],
    ["/var/lib/shop", "/var/lib"],
  ] as const) {
    const { message } = new DirectoryNotWritableError(asked, 0, 995, 995, stopped);
    const command = `install -d -o 995 -g 995 ${asked}`;
    expect(message).toContain(`runs as uid 995 and cannot make ${asked} in ${stopped}, which uid 0 owns`);
    expect(message).toContain(`Run \`${command}\` once as root`);
    expect(message).toContain(`docker run --rm -u 0 --volumes-from <container> <image> ${command}\``);
    expect(message).toContain(`docker compose run --rm -u 0 <service> ${command}\``);
    expect(changedIn(message)).toEqual([asked]);
  }
});

describe.skipIf(uid === undefined || uid === 0)("a directory the server cannot write fails the boot", () => {
  let dir: string;
  let readOnly: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "akan-unwritable-"));
    readOnly = path.join(dir, "sqlite");
    Bun.spawnSync(["mkdir", readOnly]);
    chmodSync(readOnly, 0o555);
  });
  afterEach(() => {
    chmodSync(readOnly, 0o755);
    TestFolders.removeNow(dir);
  });
  const expectRefused = (error: unknown, target = readOnly) => {
    expect(DirectoryNotWritableError.is(error, "directoryNotWritable")).toBe(true);
    expect((error as Error).message).toContain(`runs as uid ${uid} and cannot write ${target}, which uid ${uid} owns`);
    expect((error as Error).message).toContain(`chmod u+rwx ${target}`);
  };

  const expectUnmade = (error: unknown, asked: string) => {
    expect(DirectoryNotWritableError.is(error, "directoryNotWritable")).toBe(true);
    const { message } = error as Error;
    expect(message).toContain(`cannot make ${asked} in ${readOnly}, which uid ${uid} owns`);
    expect(message).toContain(`Run \`install -d -o ${uid} -g ${process.getgid?.()} ${asked}\` once`);
    expect(changedIn(message)).toEqual([asked]);
  };

  test("SqliteDatabase, before it opens the file", async () => {
    const database = Object.assign(new SqliteDatabase(), { config: { filePath: path.join(readOnly, "app.db") } });
    expectRefused(await refusedFor(() => database.onInit()));
  });

  test("the solid SQLite file", async () => {
    const config = {
      ...getSolidConfig({ solid: { filePath: "unused.db" } }),
      filePath: path.join(readOnly, "_solid.db"),
    };
    expectRefused(await refusedFor(() => SolidDatabase.open(config)));
  });

  test.each(["data", "shop/data/sqlite"])("either file, in %s that is still to be made there", async (folder) => {
    const asked = path.join(readOnly, folder);
    const filePath = path.join(asked, "app.db");
    const database = Object.assign(new SqliteDatabase(), { config: { filePath } });
    expectUnmade(await refusedFor(() => database.onInit()), asked);
    const config = { ...getSolidConfig({ solid: { filePath: "unused.db" } }), filePath };
    expectUnmade(await refusedFor(() => SolidDatabase.open(config)), asked);
  });

  test("a folder no command on it alone would open: it names another place, and changes nothing", async () => {
    chmodSync(readOnly, 0o600);
    const asked = path.join(readOnly, "data");
    const closed = (await refusedFor(() => DirectoryNotWritableError.assert(asked))) as Error;
    expect(closed.message).toEndWith(
      `cannot make ${asked} in ${readOnly}, which uid ${uid} owns. Choose a folder outside of ${readOnly}.`,
    );
    const { message } = new DirectoryNotWritableError("/", 0, 995, 995);
    expect(message).toEndWith("cannot write /, which uid 0 owns. Choose a folder inside of it.");
  });

  test.each(["my shop", "o'neil", "a$HOME"])(
    "each command it prints makes the folder %s, and nothing beside it",
    (name) => {
      const asked = path.join(dir, name, "data");
      const { message } = new DirectoryNotWritableError(asked, 0, uid ?? 0, process.getgid?.() ?? 0, dir);
      const [, plain] = /Run `(.+?)` once as root/.exec(message) ?? [];
      const [, docker] = /<container> <image> (.+?)`; Compose/.exec(message) ?? [];
      const cwd = path.join(dir, "cwd");
      mkdirSync(cwd);
      for (const command of [plain, docker]) {
        Bun.spawnSync(["sh", "-c", command ?? ""], { cwd, stderr: "ignore" });
        expect(readdirSync(cwd)).toEqual([]);
        expect(readdirSync(dir).toSorted()).toEqual(["cwd", name, "sqlite"].toSorted());
        expect(readdirSync(path.join(dir, name))).toEqual(["data"]);
        TestFolders.removeNow(path.join(dir, name));
      }
    },
  );

  test("a folder that is there is quoted too, where its name needs it", () => {
    const given = new DirectoryNotWritableError("/srv/my shop/o'neil", 0, 995, 995);
    expect(given.message).toContain(`Run \`chown -R 995:995 '/srv/my shop/o'\\''neil'\` once as root`);
    const opened = new DirectoryNotWritableError("/srv/a$HOME", 995, 995, 995);
    expect(opened.message).toContain("Run `chmod u+rwx '/srv/a$HOME'` once as root");
  });

  test("a folder that is there and closed to the server itself is opened, not given up for another place", async () => {
    chmodSync(readOnly, 0o600);
    expectRefused(await refusedFor(() => DirectoryNotWritableError.assert(readOnly)));
  });

  test("either file, where nothing of its path is there yet: it asks for no folder of the system", async () => {
    const filePath = "/etc/akan-shop/sqlite/app.db";
    const database = Object.assign(new SqliteDatabase(), { config: { filePath } });
    const config = { ...getSolidConfig({ solid: { filePath: "unused.db" } }), filePath };
    for (const run of [() => database.onInit(), () => SolidDatabase.open(config)])
      expect(((await refusedFor(run)) as Error).message).not.toMatch(/chown -R \d+:\d+ \/etc[`\s]/);
  });

  test("BlobStorage, at the root it cannot make", async () => {
    const storage = Object.assign(new BlobStorage(), {
      root: path.join(dir, "local/app/backend"),
      privateRoot: path.join(readOnly, "app/server-private"),
    });
    expectUnmade(await refusedFor(() => storage.onInit()), storage.privateRoot);
  });

  test("passes a writable directory and an in-memory database", async () => {
    chmodSync(readOnly, 0o755);
    const storage = Object.assign(new BlobStorage(), {
      root: path.join(readOnly, "app/backend"),
      privateRoot: path.join(readOnly, "app/server-private"),
    });
    expect(await refusedFor(() => storage.onInit())).toBeNull();
    expect(await refusedFor(() => DirectoryNotWritableError.assertFileDir(":memory:"))).toBeNull();
  });
});
