import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DesktopServerStatus } from "../../../@akanjs/native/packages/desktop/src/plugin.ts";
import {
  createDesktopServer,
  createServerStatus,
  type DesktopServer,
} from "../../../@akanjs/native/packages/desktop/src/server.ts";
import { takeBackDatabase } from "../../../@akanjs/native/packages/desktop/src/serverData.ts";
import { TestFolders } from "../../test/testFolders";

const FIRST = "202601010000_first";
const SECOND = "202601020000_second";

let home = "";
let database = "";
let copy = "";
let record = "";
const running: DesktopServer[] = [];
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "akan-desktop-migration-"));
  database = path.join(home, "data", "db", "desktopApp-main.db");
  copy = `${database}.pre-migration`;
  record = path.join(home, "data", "migration.json");
  mkdirSync(path.join(home, "Resources", "server"), { recursive: true });
  writeFileSync(path.join(home, "Resources", "server.bunfig.toml"), "");
  writeFileSync(
    path.join(home, "Resources", "server", "main.js"),
    `import { AkanApp } from ${JSON.stringify(path.join(import.meta.dir, "../akanApp.ts"))};
await new AkanApp(${JSON.stringify(path.join(import.meta.dir, "desktopApp.fixture.ts"))}).start();`,
  );
});
afterEach(async () => {
  await Promise.all(running.splice(0).map(async (server) => await server.stop()));
  TestFolders.removeNow(home);
});

//? The shell hands its server none of its own variables, and CI measures what a child runs through these two.
const coverage = Object.fromEntries(
  ["BUN_OPTIONS", "CHILD_COVERAGE_DIR"].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
);

interface LaunchOptions {
  migrate?: string | null;
  cut?: string;
  /** What the updates plugin does with the server before it starts. */
  setup?: (status: DesktopServerStatus) => Promise<void>;
}

/** One run of the installed app, as its shell starts it, with a release that carries `migrations`. */
const launch = async (migrations: string[], { migrate = "all", cut, setup }: LaunchOptions = {}) => {
  const dataDir = path.join(home, "data");
  const { status, setState, follow } = createServerStatus({ migrates: migrate ? dataDir : undefined });
  await setup?.(status);
  const gaveUp: string[] = [];
  const server = createDesktopServer({
    resources: path.join(home, "Resources"),
    dataDir,
    session: status.session,
    manifest: {
      entry: "main.js",
      env: {
        ...coverage,
        AKAN_PUBLIC_APP_NAME: "desktopApp",
        AKAN_PUBLIC_REPO_NAME: "akan",
        AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
        AKAN_PUBLIC_ENV: "main",
        AKAN_PUBLIC_OPERATION_MODE: "edge",
        AKAN_DATABASE_MODE: "single",
        AKAN_DATABASE_MODES: "single",
        AKAN_SSR: "false",
        AKAN_CSR: "false",
        AKAN_MCP: "false",
        AKAN_SHUTDOWN_TIMEOUT_MS: "1000",
        TEST_MIGRATIONS: migrations.join(","),
        ...(cut ? { TEST_CUT: cut } : {}),
        ...(migrate ? { AKAN_MIGRATE_AT_START: migrate } : {}),
      },
      restart: 3,
    },
    readyTimeout: 40_000,
    restartDelay: () => 1,
    onState: setState,
    onGiveUp: (message) => void gaveUp.push(message),
  });
  running.push(server);
  follow(server);
  const { ready } = await server.start();
  return { status, ready, gaveUp, stop: async () => await server.stop() };
};

const inDatabase = <T>(file: string, run: (db: Database) => T): T => {
  const db = new Database(file, { strict: true });
  try {
    return run(db);
  } finally {
    db.close();
  }
};
const write = (...titles: string[]) =>
  inDatabase(database, (db) => {
    for (const title of titles)
      db.run(
        `INSERT INTO "crossItem" ("id", "createdAt", "updatedAt", "removedAt", "_doc") VALUES (?, 1, 1, NULL, ?)`,
        [`id-${title}`, JSON.stringify({ title, category: "c", score: 0 })],
      );
  });
const titles = (file = database) =>
  inDatabase(file, (db) =>
    db
      .query<{ title: string }, []>(`SELECT "_doc" ->> '$.title' AS "title" FROM "crossItem" ORDER BY "id"`)
      .all()
      .map(({ title }) => title),
  );

/** An app of an older release that has been used: `migrate` as that release had it. */
const usedApp = async (migrations: string[], migrate: string | null = "all") => {
  await openedApp(migrations, migrate);
  write("one", "two");
};
/** The same, opened and closed without a row saved. */
const openedApp = async (migrations: string[], migrate: string | null = "all") => {
  const app = await launch(migrations, { migrate });
  expect(app.ready).toBe(true);
  await app.stop();
};
/** What the copies of the database hold, by the end of their names. */
const copies = () =>
  Object.fromEntries(
    readdirSync(path.dirname(database))
      .filter((file) => /\.pre-[a-z-]+(\..+)?$/.test(file) && !/-(wal|shm)$/.test(file))
      .map((file) => [file.slice(path.basename(database).length + 1), titles(path.join(path.dirname(database), file))]),
  );

describe("the server a desktop app carries migrates its own database", () => {
  test("what an update left to run is applied once, before the server answers, after a copy", async () => {
    await usedApp([FIRST]);
    const update = await launch([FIRST, SECOND]);
    expect(update.ready).toBe(true);
    //? The first migration came with the installation, whose rows never had the shape before it.
    expect(titles()).toEqual(["oneb", "twob"]);
    expect(titles(copy)).toEqual(["one", "two"]);
    await update.stop();

    const next = await launch([FIRST, SECOND]);
    expect(next.ready).toBe(true);
    expect(titles()).toEqual(["oneb", "twob"]);
    expect([existsSync(copy), existsSync(record)]).toEqual([false, false]);
  }, 60_000);

  test("without desktop.server.migrate nothing runs, and { from } leaves out what is older", async () => {
    await usedApp([FIRST], null);
    const plain = await launch([FIRST, SECOND], { migrate: null });
    expect(plain.ready).toBe(true);
    await plain.stop();
    expect(titles()).toEqual(["one", "two"]);

    const opted = await launch([FIRST, SECOND], { migrate: SECOND });
    expect(opted.ready).toBe(true);
    expect(titles()).toEqual(["oneb", "twob"]);
    await opted.stop();

    const all = await launch([FIRST, SECOND]);
    expect(all.ready).toBe(true);
    expect(titles()).toEqual(["oneb", "twob"]);
  }, 60_000);

  test("nothing is copied while nothing is left to migrate, on a new computer or a later start", async () => {
    await openedApp([FIRST, SECOND]);
    expect([copies(), existsSync(record)]).toEqual([{}, false]);
    write("one");
    const update = await launch([FIRST, SECOND, "202601030000_reports"]);
    expect(update.ready).toBe(true);
    expect(titles()).toEqual(["one"]);
    expect([copies(), existsSync(record)]).toEqual([{}, false]);
  }, 60_000);

  test("{ from } on a computer without a row: a new one has nothing to migrate, an opened one is on record", async () => {
    await openedApp([FIRST, SECOND], SECOND);
    write("new");
    await openedApp([FIRST, SECOND]);
    expect(titles()).toEqual(["new"]);

    rmSync(path.join(home, "data"), { recursive: true });
    await openedApp([], null);
    await openedApp([FIRST, SECOND], SECOND);
    expect(copies()).toEqual({ "pre-migration": [] });
    write("late");
    await openedApp([FIRST, SECOND]);
    expect(titles()).toEqual(["late"]);
  }, 90_000);

  test("a copy that cannot be made leaves the rows as they are, and the next start that can makes it", async () => {
    await usedApp([]);
    mkdirSync(path.join(copy, "in the way"), { recursive: true });
    const update = await launch([FIRST]);
    expect(update.ready).toBe(false);
    expect(update.gaveUp).toHaveLength(1);
    await update.stop();
    expect(titles()).toEqual(["one", "two"]);
    expect(existsSync(record)).toBe(false);

    rmSync(copy, { recursive: true });
    const next = await launch([FIRST]);
    expect(next.ready).toBe(true);
    expect(titles()).toEqual(["onea", "twoa"]);
    expect(copies()).toEqual({ "pre-migration": ["one", "two"] });
  }, 60_000);

  test("an update that is taken back finds the rows it had, and the newer ones are kept beside them", async () => {
    await usedApp([]);
    const update = await launch([FIRST]);
    const { session } = update.status;
    expect(await update.status.takeBack("another run")).toBe(false);
    expect(await update.status.takeBack(session)).toBe(true);
    expect(update.status.state).toBe("stopped");
    expect(titles()).toEqual(["one", "two"]);
    expect(titles(`${database}.pre-rollback`)).toEqual(["onea", "twoa"]);
    expect(await update.status.takeBack(session)).toBe(false);

    const older = await launch([]);
    expect(older.ready).toBe(true);
    await older.stop();
    const again = await launch([FIRST]);
    expect(again.ready).toBe(true);
    expect(titles()).toEqual(["onea", "twoa"]);
  }, 90_000);

  test("a run that could not take the database back yet leaves the copy to the one after it", async () => {
    await usedApp([]);
    const update = await launch([FIRST]);
    await update.stop();
    const holder = new Database(database);
    holder.query(`SELECT "id" FROM "crossItem"`).all();
    const tried = await launch([FIRST], {
      setup: async (status) => {
        await expect(status.takeBack(update.status.session)).rejects.toThrow("still open in another process");
      },
    });
    expect(tried.ready).toBe(true);
    await tried.stop();
    holder.close();
    await launch([], { setup: async (status) => void (await status.takeBack(update.status.session)) });
    expect(titles()).toEqual(["one", "two"]);
  }, 60_000);

  test.each([
    ["finished in its first start", [FIRST]],
    ["came halfway in each start", [FIRST, "202601030000_fails"]],
  ])(
    "a trial of several starts goes back to the rows from before the first: a migration that %s",
    async (_, release) => {
      await usedApp([]);
      const first = await launch(release);
      await first.stop();
      const { session } = first.status;
      write("three");
      for (const _start of [2, 3]) {
        const later = await launch(release, { setup: async (status) => status.resume(session) });
        expect(later.ready).toBe(first.ready);
        await later.stop();
        expect(titles()).toEqual(["onea", "three", "twoa"]);
        expect(titles(copy)).toEqual(["one", "two"]);
      }
      await launch([], { setup: async (status) => void (await status.takeBack(session)) });
      expect(titles()).toEqual(["one", "two"]);
      expect(titles(`${database}.pre-rollback`)).toEqual(["onea", "three", "twoa"]);
    },
    90_000,
  );

  test("a migration that fails, or whose verify finds problems, writes nothing and starts no server", async () => {
    await usedApp([]);
    for (const broken of ["202601030000_fails", "202601030000_unverified"]) {
      const update = await launch([broken]);
      expect(update.ready).toBe(false);
      expect(update.gaveUp).toHaveLength(1);
      expect(titles()).toEqual(["one", "two"]);
    }
    const fixed = await launch([FIRST, "202601030000_reports"]);
    expect(fixed.ready).toBe(true);
    expect(titles()).toEqual(["onea", "twoa"]);
  }, 90_000);

  test("the copy from before a migration that failed halfway outlives the starts after it, until one succeeds", async () => {
    const beforeFailure = `${database}.pre-failed-migration`;
    await usedApp([]);
    for (const _start of [1, 2, 3]) {
      const update = await launch([FIRST, "202601030000_fails"]);
      expect(update.ready).toBe(false);
      await update.stop();
      expect(titles()).toEqual(["onea", "twoa"]);
    }
    expect(titles(beforeFailure)).toEqual(["one", "two"]);
    expect(titles(copy)).toEqual(["onea", "twoa"]);

    const fixed = await launch([FIRST, SECOND]);
    expect(fixed.ready).toBe(true);
    expect(titles()).toEqual(["oneab", "twoab"]);
    expect(titles(beforeFailure)).toEqual(["one", "two"]);
    await fixed.stop();
    const next = await launch([FIRST, SECOND]);
    expect(next.ready).toBe(true);
    expect([copy, beforeFailure, record].map((file) => existsSync(file))).toEqual([false, false, false]);
  }, 90_000);

  test("an older release put back by hand after a failure halfway keeps the copy it could be mended from", async () => {
    await usedApp([]);
    const update = await launch([FIRST, "202601030000_fails"]);
    expect(update.ready).toBe(false);
    await update.stop();
    await openedApp([]);
    expect(titles()).toEqual(["onea", "twoa"]);
    expect(copies()).toEqual({ "pre-migration": ["one", "two"] });
  }, 60_000);

  test("a server cut off in the middle goes on where it was, with the copy from before its first try", async () => {
    await usedApp([]);
    const update = await launch(["202601030000_cut"], { cut: path.join(home, "cut") });
    expect(update.ready).toBe(true);
    expect(existsSync(path.join(home, "cut"))).toBe(true);
    expect(titles()).toEqual(["onec", "twoc"]);
    expect(titles(copy)).toEqual(["one", "two"]);
  }, 60_000);

  test("two servers on one database migrate it once", async () => {
    await usedApp([]);
    const both = await Promise.all([launch([FIRST, SECOND]), launch([FIRST, SECOND])]);
    expect(both.map(({ ready }) => ready)).toEqual([true, true]);
    expect(titles()).toEqual(["oneab", "twoab"]);
  }, 60_000);

  test("two servers of one trial leave the copy from before either, whole", async () => {
    await usedApp([]);
    const setup = async (status: DesktopServerStatus) => status.resume("trial");
    const both = await Promise.all([launch([FIRST, SECOND], { setup }), launch([FIRST, SECOND], { setup })]);
    expect(both.map(({ ready }) => ready)).toEqual([true, true]);
    await Promise.all(both.map(async ({ stop }) => await stop()));
    expect(titles()).toEqual(["oneab", "twoab"]);
    expect(copies()).toEqual({ "pre-migration": ["one", "two"] });
    expect(await takeBackDatabase(path.join(home, "data"), "trial")).toBe(true);
    expect(titles()).toEqual(["one", "two"]);
  }, 60_000);
});
