import { Database } from "bun:sqlite";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import * as fsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { resetEnvCache } from "../../base/baseEnv";
import { TestFolders } from "../../test/testFolders";

const actualFs = { ...fsPromises };
let liveFile = "";
let stepsLeft = Number.POSITIVE_INFINITY;
let linkFailure: "ENOTSUP" | "ENOSPC" | null = null;
let stepsToFull = Number.POSITIVE_INFINITY;

//? A killed process runs no step after the one it died in, so from there on every step on the live files throws.
const stepping =
  <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) =>
  async (...args: Args) => {
    if (args.some((arg) => String(arg).startsWith(liveFile))) {
      if (stepsLeft <= 0) throw new Error("killed");
      stepsLeft--;
      if (stepsToFull-- === 0) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    }
    return await run(...args);
  };
await mock.module("node:fs/promises", () => ({
  ...actualFs,
  rename: stepping(actualFs.rename),
  link: stepping(async (from: string, to: string) => {
    if (linkFailure) throw Object.assign(new Error(linkFailure), { code: linkFailure });
    await actualFs.link(from, to);
  }),
  copyFile: stepping(actualFs.copyFile),
  rm: stepping(actualFs.rm),
}));
const { SqliteSnapshot } = await import("./sqliteSnapshot");
const { SnapshotRestore } = await import("./snapshotRestore");
const { OpsCommand } = await import("./opsCommand");
const { AgeEncryption } = await import("./ageEncryption");
const { BackupLedger } = await import("./backupLedger");

let root = "";
let manifestPath = "";
let runs = 0;
const journals = ["wal", "delete"] as const;

const write = (db: Database, value: string, rows: number) => {
  for (let idx = 0; idx < rows; idx++) db.run("INSERT INTO t (v) VALUES (?)", [value.repeat(500)]);
};

/** The files of an app that was killed: some of its rows are only in the `-wal`, or half a write is in `-journal`. */
const crashed = (dir: string, journal: (typeof journals)[number] = "wal") => {
  const file = path.join(dir, "crashed.db");
  const db = new Database(file, { create: true });
  db.run(`PRAGMA journal_mode = ${journal}`);
  db.run("PRAGMA wal_autocheckpoint = 0");
  for (const setting of ["cache_size", "cache_spill"]) db.run(`PRAGMA ${setting} = 1`);
  db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
  write(db, "old", 10);
  if (journal === "wal") {
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    write(db, "old", 30);
  } else {
    db.run("BEGIN IMMEDIATE");
    db.run("UPDATE t SET v = replace(v, 'old', 'cut')");
    write(db, "cut", 500);
  }
  const live = path.join(dir, "app.db");
  for (const suffix of ["", "-wal", "-shm", "-journal"])
    if (existsSync(`${file}${suffix}`)) copyFileSync(`${file}${suffix}`, `${live}${suffix}`);
  if (journal === "delete") db.run("ROLLBACK");
  db.close();
  return live;
};

const rowsOf = (file: string) => {
  if (!existsSync(file)) return "no database";
  const db = new Database(file);
  try {
    const rows = db.query("SELECT substr(v, 1, 3) AS v, count(*) AS n FROM t GROUP BY 1 ORDER BY 1").all() as {
      v: string;
      n: number;
    }[];
    return rows.map(({ v, n }) => `${n} ${v}`).join(", ");
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    db.close();
  }
};

/** What an app started on these files would read, asked of a copy, as opening a database changes its files. */
const appReads = (live: string) => {
  const dir = path.join(root, `read-${++runs}`);
  cpSync(path.dirname(live), dir, { recursive: true });
  return rowsOf(path.join(dir, path.basename(live)));
};

const keptIn = (live: string) =>
  readdirSync(path.dirname(live))
    .filter((name) => /\.pre-restore-[\dTZ-]+$/.test(name))
    .map((name) => appReads(path.join(path.dirname(live), name)));

const restore = async (live: string, now = new Date("2026-12-25T00:00:00Z")) =>
  await SnapshotRestore.run({ manifestPath, sources: { main: live, solid: null }, now });

const liveDir = () => {
  const dir = path.join(root, `live-${++runs}`);
  mkdirSync(dir);
  return dir;
};

beforeAll(async () => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "opsapp",
    AKAN_PUBLIC_REPO_NAME: "akan",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_ENV: "main",
    AKAN_PUBLIC_OPERATION_MODE: "local",
    AKAN_DATABASE_MODE: "single",
  });
  resetEnvCache();
  root = mkdtempSync(path.join(tmpdir(), "akan-restore-"));
  const source = path.join(root, "source.db");
  const db = new Database(source, { create: true });
  db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
  db.transaction(() => write(db, "new", 200))();
  db.close();
  liveFile = "nowhere";
  ({ manifestPath } = await SqliteSnapshot.capture({ id: "s1", dir: root, sources: { main: source, solid: null } }));
});

beforeEach(() => {
  liveFile = "nowhere";
  stepsToFull = Number.POSITIVE_INFINITY;
  stepsLeft = Number.POSITIVE_INFINITY;
  linkFailure = null;
});

afterAll(() => {
  TestFolders.removeNow(root);
  delete process.env.AKAN_DATABASE_MODE;
  resetEnvCache();
});

describe("SnapshotRestore", () => {
  test.each(journals)("puts the snapshot in place and keeps every row the old files held (%s)", async (journal) => {
    const live = crashed(liveDir(), journal);
    const { restored } = await restore(live);
    expect(appReads(live)).toBe("200 new");
    expect(restored[0]?.preservedAs).toBe(`${live}.pre-restore-2026-12-25T00-00-00-000Z`);
    expect(keptIn(live)).toEqual([journal === "wal" ? "40 old" : "10 old"]);
  });

  test.each([
    ["wal", ["-wal", "-shm"]],
    ["wal", ["-wal"]],
    ["delete", ["-journal"]],
  ] as const)(
    "a log left by a database that was deleted (%s, %j) never reaches the restored one",
    async (journal, left) => {
      const live = crashed(liveDir(), journal);
      for (const suffix of ["", "-wal", "-shm", "-journal"])
        if (!(left as readonly string[]).includes(suffix)) rmSync(`${live}${suffix}`, { force: true });
      const { restored } = await restore(live);
      expect(appReads(live)).toBe("200 new");
      const kept = `${live}.pre-restore-2026-12-25T00-00-00-000Z`;
      expect(restored[0]).toMatchObject({
        preservedAs: null,
        moved: left.map((suffix) => ({ from: `${live}${suffix}`, to: `${kept}${suffix}` })),
      });
      for (const suffix of left) expect(existsSync(`${kept}${suffix}`)).toBe(true);
    },
  );

  test("restores on a new machine, where the folder of the database is not there yet", async () => {
    const live = path.join(liveDir(), "sqlite", "app.db");
    const { restored } = await restore(live);
    expect(restored).toEqual([{ role: "main", target: live, preservedAs: null, moved: [] }]);
    expect(appReads(live)).toBe("200 new");
  });

  test("a database too damaged to open is replaced all the same, and kept as it was", async () => {
    const live = crashed(liveDir());
    for (const file of [live, `${live}-wal`]) writeFileSync(file, "not a database".repeat(1000));
    const { restored } = await restore(live);
    expect(appReads(live)).toBe("200 new");
    expect(await Bun.file(restored[0]?.preservedAs ?? "").text()).toBe("not a database".repeat(1000));
  });

  test.each([
    ["wal", "hard links"],
    ["delete", "hard links"],
    ["wal", "no hard links"],
  ] as const)(
    "killed at any step it leaves the old rows or the new ones, and a second run ends in the new (%s, %s)",
    async (journal, links) => {
      linkFailure = links === "hard links" ? null : "ENOTSUP";
      const old = journal === "wal" ? "40 old" : "10 old";
      const left: string[] = [];
      for (let step = 0; ; step++) {
        const live = crashed(liveDir(), journal);
        liveFile = live;
        stepsLeft = step;
        const finished = await restore(live).then(
          () => true,
          () => false,
        );
        liveFile = "nowhere";
        if (finished) break;
        left.push(appReads(live));
        await restore(live, new Date("2026-12-25T01:00:00Z"));
        expect(appReads(live)).toBe("200 new");
        expect(keptIn(live)).toContain(old);
      }
      expect(left.length).toBeGreaterThan(1);
      expect(left.filter((rows) => rows !== old && rows !== "200 new")).toEqual([]);
    },
  );

  test.each([
    ["wal", "hard links"],
    ["delete", "hard links"],
    ["wal", "no hard links"],
  ] as const)(
    "a disk that is full at any step leaves the old rows, no file of the restore, and is told with the room it needs (%s, %s)",
    async (journal, links) => {
      linkFailure = links === "hard links" ? null : "ENOTSUP";
      const refusals: string[] = [];
      for (let step = 0; ; step++) {
        const live = crashed(liveDir(), journal);
        liveFile = live;
        stepsToFull = step;
        const refusal = await restore(live).then(
          () => null,
          (error: Error & { code?: string }) => `${error.code}: ${error.message}`,
        );
        const isOver = stepsToFull >= 0;
        liveFile = "nowhere";
        stepsToFull = Number.POSITIVE_INFINITY;
        expect(readdirSync(path.dirname(live)).filter((name) => name.includes(".tmp"))).toEqual([]);
        if (isOver) break;
        expect(appReads(live)).toBe(refusal ? (journal === "wal" ? "40 old" : "10 old") : "200 new");
        if (refusal) refusals.push(refusal);
      }
      expect(refusals).not.toEqual([]);
      for (const refusal of refusals)
        expect(refusal).toMatch(
          /^noRoom: there is no room for it, and nothing was replaced\. It needs \d+\.\d MB in .*live-\d+, where \d+\.\d MB are free/,
        );
    },
  );

  test("a restore the disk has no room for leaves the scheduled backups their folder, and nothing kept", async () => {
    const live = crashed(liveDir());
    const { line } = await BackupLedger.open(live);
    linkFailure = "ENOTSUP";
    liveFile = live;
    stepsToFull = 1;
    await expect(restore(live)).rejects.toMatchObject({ code: "noRoom" });
    liveFile = "nowhere";
    expect((await BackupLedger.open(live)).line).toBe(line);
    expect(keptIn(live)).toEqual([]);
  });

  test("the room it names holds a copy of the old database only where the volume has no hard links", async () => {
    const unpacked = (JSON.parse(readFileSync(manifestPath, "utf8")) as { files: { sizeBytes: number }[] }).files[0];
    const needed = async (failure: typeof linkFailure) => {
      const live = crashed(liveDir(), "delete");
      linkFailure = failure;
      liveFile = live;
      stepsToFull = 1;
      const { message } = await restore(live).then(
        () => new Error("restored"),
        (error: Error) => error,
      );
      liveFile = "nowhere";
      return { megabytes: Number(/It needs (\d+\.\d) MB/.exec(message)?.[1]), old: readFileSync(live).length };
    };
    const own = (unpacked?.sizeBytes ?? 0) + 1_000_000;
    const linked = await needed("ENOSPC");
    expect(linked.megabytes).toBe(Math.ceil(own / 100_000) / 10);
    const copied = await needed("ENOTSUP");
    expect(copied.megabytes).toBe(Math.ceil((own + copied.old) / 100_000) / 10);
  });

  test("another key than the backup's is refused with the key it is sealed to, and changes nothing", async () => {
    const [own, other] = [AgeEncryption.generateIdentity(), AgeEncryption.generateIdentity()];
    const dir = liveDir();
    const sealed = await SqliteSnapshot.capture({
      id: "sealed",
      dir,
      sources: { main: path.join(root, "source.db"), solid: null },
      encryptor: await AgeEncryption.encryptor([own.recipient]),
    });
    const live = crashed(liveDir());
    const run = async (identity: string) =>
      await SnapshotRestore.run({
        manifestPath: sealed.manifestPath,
        sources: { main: live, solid: null },
        decryptor: await AgeEncryption.decryptor([identity]),
      });
    await expect(run(other.identity)).rejects.toMatchObject({
      code: "wrongKey",
      message: expect.stringContaining(`sealed to ${own.recipient.slice(0, 24)}…`),
    });
    expect(appReads(live)).toBe("40 old");
    await run(own.identity);
    expect(appReads(live)).toBe("200 new");
  });

  test("the command names every file it moved", async () => {
    const live = crashed(liveDir());
    rmSync(live);
    const out: string[] = [];
    const stdout = spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      out.push(String(chunk));
      return true;
    });
    try {
      expect(await OpsCommand.run(["restore", manifestPath, "--db", live, "--force"])).toBe(0);
    } finally {
      stdout.mockRestore();
    }
    const text = out.join("");
    expect(text).toContain(`restored main → ${live}\n`);
    expect(text).toMatch(/moved .*app\.db-wal → .*app\.db\.pre-restore-.*-wal\n/);
    expect(text).toMatch(/moved .*app\.db-shm → .*app\.db\.pre-restore-.*-shm\n/);
  });

  test("the command refuses where the data is in Postgres or no mode says where it is, unless a file is named", async () => {
    const live = crashed(liveDir());
    const before = readFileSync(live);
    const env = {
      AKAN_PUBLIC_ENV: "main",
      AKAN_PUBLIC_OPERATION_MODE: "cloud",
      AKAN_DATABASE_MODE: "cluster",
      SQLITE_DATABASE_PATH: live,
    };
    const kept = [...Object.keys(env), "AKAN_DATABASE_MODES"].map((key) => [key, process.env[key]] as const);
    const err: string[] = [];
    const written = spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      err.push(String(chunk));
      return true;
    });
    const silent = spyOn(process.stdout, "write").mockImplementation(() => true);
    Object.assign(process.env, env);
    resetEnvCache();
    try {
      expect(await OpsCommand.run(["restore", manifestPath, "--force"])).toBe(1);
      expect(err.join("")).toContain('this app keeps its data in Postgres ("cluster")');
      expect(readFileSync(live).equals(before)).toBe(true);
      const unknown = [
        [{ AKAN_DATABASE_MODE: "", AKAN_DATABASE_MODES: "single,cluster" }, "AKAN_DATABASE_MODE names neither"],
        [{ AKAN_DATABASE_MODE: "clustr", AKAN_DATABASE_MODES: "cluster" }, "must be one of single"],
        [{ AKAN_DATABASE_MODE: "", AKAN_DATABASE_MODES: "cluster" }, "keeps its data in Postgres"],
      ] as const;
      for (const [modes, reason] of unknown) {
        Object.assign(process.env, modes);
        resetEnvCache();
        err.length = 0;
        expect(await OpsCommand.run(["restore", manifestPath, "--force"])).toBe(1);
        expect(err.join("")).toContain(reason);
        expect(readFileSync(live).equals(before)).toBe(true);
      }
      expect(await OpsCommand.run(["restore", manifestPath, "--db", live, "--force"])).toBe(0);
    } finally {
      for (const [key, value] of kept) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetEnvCache();
      written.mockRestore();
      silent.mockRestore();
    }
  });
});
