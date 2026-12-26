import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { resetEnvCache } from "../../base/baseEnv";
import { TestFolders } from "../../test/testFolders";
import { OpsCommand } from "./opsCommand";
import { SnapshotRestore } from "./snapshotRestore";
import type { SnapshotManifest } from "./snapshotTypes";
import { SqliteSnapshot } from "./sqliteSnapshot";

let root = "";
let manifestPath = "";
let runs = 0;
const stamp = "2026-12-24T00-00-00-000Z";

const liveDatabase = () => {
  const dir = path.join(root, `live-${++runs}`);
  mkdirSync(dir);
  const file = path.join(dir, "app.db");
  const db = new Database(file, { create: true });
  db.run("CREATE TABLE t (v TEXT)");
  db.close();
  return file;
};

const beside = (live: string) =>
  readdirSync(path.dirname(live))
    .filter((name) => name !== "app.db")
    .sort();

const command = async (...args: string[]) => {
  const out: string[] = [];
  const stdout = spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    out.push(String(chunk));
    return true;
  });
  try {
    expect(await OpsCommand.run(["restore", ...args, "--force"])).toBe(0);
  } finally {
    stdout.mockRestore();
  }
  return out.join("");
};

/** A copy of the snapshot whose manifest says something else. */
const altered = (name: string, change: (manifest: SnapshotManifest, dir: string) => void) => {
  const dir = path.join(root, name);
  mkdirSync(dir);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as SnapshotManifest;
  for (const file of manifest.files)
    writeFileSync(path.join(dir, file.name), readFileSync(path.join(path.dirname(manifestPath), file.name)));
  change(manifest, dir);
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  return path.join(dir, "manifest.json");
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
  root = mkdtempSync(path.join(tmpdir(), "akan-leftovers-"));
  const source = path.join(root, "source.db");
  const db = new Database(source, { create: true });
  db.run("CREATE TABLE t (v TEXT)");
  db.transaction(() => {
    for (let idx = 0; idx < 2000; idx++) db.run("INSERT INTO t (v) VALUES (?)", [crypto.randomUUID().repeat(10)]);
  })();
  db.close();
  ({ manifestPath } = await SqliteSnapshot.capture({ id: "s1", dir: root, sources: { main: source, solid: null } }));
});

afterAll(() => {
  TestFolders.removeNow(root);
  delete process.env.AKAN_DATABASE_MODE;
  resetEnvCache();
});

describe("what a restore leaves", () => {
  test("a killed restore's unfinished copy is gone after the next one, which says so", async () => {
    const live = liveDatabase();
    const sealed = altered("sealed", (manifest) => {
      manifest.encryption = { format: "age", recipients: [] };
    });
    const stalled = `
      const { SnapshotRestore } = await import(${JSON.stringify(path.join(import.meta.dir, "snapshotRestore.ts"))});
      const { Transform } = await import("node:stream");
      const transform = () => new Transform({ transform(chunk, _encoding, _callback) { this.push(chunk); } });
      setInterval(() => undefined, 1000);
      await SnapshotRestore.run({
        manifestPath: ${JSON.stringify(sealed)},
        sources: { main: ${JSON.stringify(live)}, solid: null },
        decryptor: { transform },
      });`;
    const restore = Bun.spawn([process.execPath, "-e", stalled], { stdout: "ignore", stderr: "inherit" });
    while (!beside(live).length && restore.exitCode === null) await Bun.sleep(10);
    restore.kill("SIGKILL");
    await restore.exited;
    expect(beside(live)).toHaveLength(1);

    const text = await command(manifestPath, "--db", live);
    expect(text).toMatch(/^removed what interrupted restores left: 1 file, \d+\.\d MB\n/);
    expect(beside(live)).toEqual([expect.stringMatching(/^app\.db\.pre-restore-[\dTZ-]+$/)]);
  });

  test("a restore that fails while it unpacks takes its unfinished copy with it", async () => {
    const live = liveDatabase();
    const cut = altered("cut", (manifest, dir) => {
      for (const file of manifest.files) {
        const packed = readFileSync(path.join(dir, file.name));
        const half = packed.subarray(0, packed.length / 2);
        writeFileSync(path.join(dir, file.name), half);
        file.uploadSha256 = new Bun.CryptoHasher("sha256").update(half).digest("hex");
      }
    });
    await expect(SnapshotRestore.run({ manifestPath: cut, sources: { main: live, solid: null } })).rejects.toThrow();
    expect(beside(live)).toEqual([]);
  });

  test("clears what 4.0.1 left, but nothing a running restore may own and no file of another name", async () => {
    const live = liveDatabase();
    const exited = Bun.spawn([process.execPath, "--version"], { stdout: "ignore" });
    await exited.exited;
    const old = new Date(Date.now() - SqliteSnapshot.staleAfterMs - 60_000);
    const gone = [
      `.restore-${stamp}.tmp`,
      `.restore-${stamp}.tmp-shm`,
      `.pre-restore-${stamp}.tmp`,
      `.restore-${SqliteSnapshot.owner("elsewhere", 1)}-${stamp}.tmp`,
    ];
    const dead = `.restore-${SqliteSnapshot.owner(hostname(), exited.pid)}-${stamp}.tmp.old`;
    const running = `.restore-${SqliteSnapshot.owner("elsewhere", 2)}-${stamp}.tmp`;
    const others = [`.pre-restore-${stamp}`, `.restore-notes.tmp`, `-copy.restore-${stamp}.tmp`];
    for (const name of [...gone, dead, running, ...others]) writeFileSync(`${live}${name}`, "x".repeat(100_000));
    for (const name of [...gone, ...others]) utimesSync(`${live}${name}`, old, old);

    const text = await command(manifestPath, "--db", live);
    expect(text).toContain("removed what interrupted restores left: 5 files, 0.5 MB\n");
    expect(text).toContain(`left alone: ${live}${running}, 0.1 MB, last written `);
    expect(beside(live).filter((name) => !/^app\.db\.pre-restore-20/.test(name))).toEqual(
      [running, ...others.slice(1)].map((name) => `app.db${name}`).sort(),
    );
  });

  test("says how many earlier databases it keeps, once there is more than the one it just named", async () => {
    const live = liveDatabase();
    expect(await command(manifestPath, "--db", live)).not.toContain("earlier databases");
    writeFileSync(`${live}.pre-restore-${stamp}`, "x".repeat(1_000_000));
    writeFileSync(`${live}.pre-restore-${stamp}-wal`, "x".repeat(1_000_000));
    const text = await command(manifestPath, "--db", live);
    expect(text).toMatch(/\n3 earlier databases are kept beside it, \d+\.\d MB: .*app\.db\.pre-restore-<time>\n/);
  });
});
