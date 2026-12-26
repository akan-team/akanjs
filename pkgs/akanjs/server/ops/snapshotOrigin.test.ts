import { Database } from "bun:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resetEnvCache } from "../../base/baseEnv";
import { BunSqliteClient } from "../../service/predefinedAdaptor/sql/driver/bunSqlite";
import { MigrationTables } from "../../service/predefinedAdaptor/sql/MigrationTables";
import { TestFolders } from "../../test/testFolders";
import { AkanServer } from "../akanServer";
import { MigrationLedger, type MigrationRun } from "../migration/migrationLedger";
import { Migrations } from "../migration/migrations";
import { AppInfo } from "./appInfo";
import { BackupLedger } from "./backupLedger";
import { OpsCommand, type OpsHost } from "./opsCommand";
import type { SnapshotManifest } from "./snapshotTypes";
import { SqliteSnapshot } from "./sqliteSnapshot";

const day = 24 * 60 * 60 * 1000;
const releasedAt = Date.parse("2026-12-20T10:00:00Z");
const heading = "202612250100_ticketHeading";
const priority = "202612250200_ticketPriority";
let root = "";
let runs = 0;
let imports = 0;
const release = spyOn(AppInfo, "build");

const run = (migrationId: string, startedAt: number, change: Partial<MigrationRun> = {}): MigrationRun => ({
  id: `${migrationId}-${startedAt}`,
  migrationId,
  kind: "apply",
  status: "done",
  target: null,
  checksum: "c",
  buildId: "newer",
  params: null,
  planHash: null,
  summary: null,
  actor: null,
  checkpoint: null,
  startedAt,
  finishedAt: startedAt,
  error: null,
  ...change,
});

/** A backup made by the build `newer`, whose database records these runs. */
const backup = async (ledger: MigrationRun[] | null, change: Partial<SnapshotManifest> = {}) => {
  const dir = path.join(root, `backup-${++runs}`);
  mkdirSync(dir);
  const source = path.join(dir, "source.db");
  const db = new Database(source, { create: true });
  db.run("CREATE TABLE t (v TEXT)");
  if (ledger) for (const sql of MigrationTables.schema({ timestampType: () => "INTEGER" })) db.run(sql);
  for (const entry of ledger ?? []) await new MigrationLedger(() => new BunSqliteClient(db)).insert(entry);
  db.close();
  release.mockReturnValue({ buildId: "newer", akanVersion: "4.0.2", builtAt: null });
  const { manifestPath } = await SqliteSnapshot.capture({ id: "s1", dir, sources: { main: source, solid: null } });
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as SnapshotManifest;
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, createdAt: "2026-12-25T08:55:10.000Z", ...change }));
  return manifestPath;
};

const hostOf = (ids: string[]): OpsHost => ({
  importServer: async () => {
    imports++;
    return {
      server: new AkanServer("opsapp"),
      migrations: new Migrations(ids.map((id) => ({ id, checksum: "c", load: async () => ({}) }))),
    };
  },
});

interface RestoreOptions {
  args?: string[];
  host?: OpsHost;
  live?: string;
}

/** Runs `ops restore` in a release built at `releasedAt` onto a database that is there already. */
const restore = async (
  manifestPath: string,
  { args = [], host, live = path.join(root, `live-${++runs}`, "app.db") }: RestoreOptions = {},
) => {
  const dir = path.dirname(live);
  mkdirSync(dir, { recursive: true });
  writeFileSync(live, "the database of today");
  release.mockReturnValue({ buildId: "older", akanVersion: "4.0.1", builtAt: new Date(releasedAt).toISOString() });
  const said: string[] = [];
  const hear = (chunk: unknown) => {
    said.push(String(chunk));
    return true;
  };
  const spies = [
    spyOn(process.stdout, "write").mockImplementation(hear),
    spyOn(process.stderr, "write").mockImplementation(hear),
  ];
  try {
    const code = await OpsCommand.run(["restore", manifestPath, "--db", live, "--force", ...args], host);
    const isReplaced = readFileSync(live, "utf8") !== "the database of today";
    return { code, text: said.join(""), isReplaced, files: readdirSync(dir) };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
};

beforeAll(() => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "opsapp",
    AKAN_PUBLIC_REPO_NAME: "akan",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_ENV: "main",
    AKAN_PUBLIC_OPERATION_MODE: "local",
    AKAN_DATABASE_MODE: "single",
  });
  resetEnvCache();
  root = mkdtempSync(path.join(tmpdir(), "akan-origin-"));
});

afterEach(() => {
  imports = 0;
});

afterAll(() => {
  release.mockRestore();
  TestFolders.removeNow(root);
  delete process.env.AKAN_DATABASE_MODE;
  resetEnvCache();
});

describe("where a backup is from", () => {
  test("a restore says which app and release made it", async () => {
    const { code, text } = await restore(await backup(null), { host: hostOf([]) });
    expect(code).toBe(0);
    expect(text).toStartWith(
      "from opsapp, main, build newer (akanjs 4.0.2), made 2026-12-25 08:55 UTC\nrestored main → ",
    );
  });

  test("and names this app beside a backup of another app or environment", async () => {
    const { code, text } = await restore(await backup(null, { environment: "debug", buildId: null }));
    expect(code).toBe(0);
    expect(text).toStartWith(
      "from opsapp, debug, build unknown (akanjs 4.0.2), made 2026-12-25 08:55 UTC. This app is opsapp, main\n",
    );
  });

  test("a backup whose migrations came after this release is refused, and nothing is changed", async () => {
    const manifestPath = await backup([run(heading, releasedAt + day), run(priority, releasedAt + 2 * day)]);
    const { code, text, isReplaced, files } = await restore(manifestPath, { host: hostOf(["202611010000_older"]) });
    expect(code).toBe(1);
    expect(text).toContain(
      `ops restore: the backup is of a newer release: ${priority} and 1 before it, applied 2026-12-22 10:00 UTC by build newer, came after this release was built (2026-12-20 10:00 UTC)`,
    );
    expect(text).toContain("or pass --allow-newer");
    expect({ isReplaced, files }).toEqual({ isReplaced: false, files: ["app.db"] });
  });

  test("--allow-newer restores it, and says what to undo", async () => {
    const manifestPath = await backup([run(priority, releasedAt + day)]);
    const { code, text, isReplaced } = await restore(manifestPath, { args: ["--allow-newer"], host: hostOf([]) });
    expect({ code, isReplaced }).toEqual({ code: 0, isReplaced: true });
    expect(text).toMatch(
      new RegExp(
        `restored main → .*\\nuploads: .*\\nApplied here and not in this release: ${priority} \\(2026-12-21 10:00 UTC, build newer\\)\\.\\n`,
      ),
    );
  });

  test("a migration cut off halfway counts as well", async () => {
    const cutOff = run(priority, releasedAt + day, { status: "running", finishedAt: null });
    const manifestPath = await backup([cutOff]);
    const source = path.join(path.dirname(path.dirname(manifestPath)), "source.db");
    const db = new Database(source);
    db.run(
      `INSERT INTO "${MigrationTables.change}" ("runId", "seq", "tableName", "docId", "op", "before", "after") VALUES ('${cutOff.id}', 0, 't', '1', 'update', '{}', '{}')`,
    );
    db.close();
    release.mockReturnValue({ buildId: "newer", akanVersion: "4.0.2", builtAt: null });
    const capture = await SqliteSnapshot.capture({ id: "s2", dir: root, sources: { main: source, solid: null } });
    const { code, text } = await restore(capture.manifestPath, { host: hostOf([]) });
    expect(code).toBe(1);
    expect(text).toContain(`a newer release: ${priority}, applied`);
  });

  test("a script deleted before this release was built refuses nothing, but is named", async () => {
    const manifestPath = await backup([run(heading, releasedAt - day)]);
    const { code, text, isReplaced } = await restore(manifestPath, { host: hostOf([]) });
    expect({ code, isReplaced }).toEqual({ code: 0, isReplaced: true });
    expect(text).toContain(`Applied here and not in this release: ${heading} (2026-12-19 10:00 UTC, build newer).\n`);
    expect(text).toContain("If its file was deleted once every environment had applied it, leave it as it is.\n");
  });

  test("migrations this release carries, or that were rolled back, are no news", async () => {
    const undone = run(priority, releasedAt + day);
    const rollback = run(priority, releasedAt + 2 * day, { id: "undo", kind: "rollback", target: undone.id });
    const { code, text } = await restore(await backup([run(heading, releasedAt + day), undone, rollback]), {
      host: hostOf([heading]),
    });
    expect(code).toBe(0);
    expect(text).not.toContain("release:");
    expect(imports).toBe(1);
  });

  test("the app's server is imported only for a backup that has migrations", async () => {
    expect((await restore(await backup([]), { host: hostOf([]) })).code).toBe(0);
    expect((await restore(await backup(null), { host: hostOf([]) })).code).toBe(0);
    expect(imports).toBe(0);
  });

  test("a server that cannot be imported stops no restore", async () => {
    const importServer = async () => {
      throw new Error("no secret here");
    };
    const { code, text, isReplaced } = await restore(await backup([run(priority, releasedAt + day)]), {
      host: { importServer },
    });
    expect({ code, isReplaced }).toEqual({ code: 0, isReplaced: true });
    expect(text).toContain("which migrations this release carries could not be read (no secret here)");
  });

  test("a restore that was refused leaves the scheduled backups their folder, and one that ran begins another", async () => {
    const live = path.join(root, `live-${++runs}`, "app.db");
    mkdirSync(path.dirname(live));
    writeFileSync(live, "the database of today");
    const { line } = await BackupLedger.open(live);
    const newer = await backup([run(heading, releasedAt + day)]);
    expect((await restore(newer, { host: hostOf([]), live })).code).toBe(1);
    expect((await BackupLedger.open(live)).line).toBe(line);
    expect((await restore(newer, { host: hostOf([]), live, args: ["--allow-newer"] })).code).toBe(0);
    expect((await BackupLedger.open(live)).line).not.toBe(line);
  });
});
