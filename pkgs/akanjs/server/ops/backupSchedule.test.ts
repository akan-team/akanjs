import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Logger } from "akanjs/common";
import type { ScheduleAdaptor } from "akanjs/service";
import { ErrorReporting } from "../../signal/errorReporting";
import { until } from "../../test/until";
import { BackupId } from "./backupId";
import { BackupScene } from "./backupScene.fixture";
import { BackupSchedule } from "./backupSchedule";
import { BucketStandIn } from "./bucketStandIn.fixture";
import { SqliteSnapshot } from "./sqliteSnapshot";

const mainFixture = path.join(import.meta.dir, "opsMain.fixture.ts");

class HeldScheduler {
  readonly crons = new Map<string, () => Promise<void>>();
  readonly intervals = new Map<string, () => Promise<void>>();
  readonly destroys = new Map<string, () => Promise<void>>();
  registerCron(key: string, cron: string, run: () => Promise<void>) {
    this.crons.set(`${key} ${cron}`, run);
  }
  registerInterval(key: string, _ms: number, run: () => Promise<void>) {
    this.intervals.set(key, run);
  }
  registerDestroy(key: string, run: () => Promise<void>) {
    this.destroys.set(key, run);
  }
}

let scene: BackupScene;
let scheduler: HeldScheduler;
let lines: string[];
let restoreLog: () => void;

beforeEach(() => {
  scene = new BackupScene({ AKAN_BACKUP_SCHEDULE: "0 3 * * *" });
  scheduler = new HeldScheduler();
  lines = [];
  const spies = (["info", "warn", "error"] as const).map((level) =>
    spyOn(Logger.prototype, level).mockImplementation((message: string) => void lines.push(`${level} ${message}`)),
  );
  restoreLog = () => {
    for (const spy of spies) spy.mockRestore();
  };
});
afterEach(() => {
  restoreLog();
  ErrorReporting.use(null);
  scene.close();
});

const options = () => ({
  scheduler: scheduler as unknown as ScheduleAdaptor,
  getAdaptor: () => ({ config: { filePath: scene.main } }),
});
const prepare = async (command = (...args: string[]) => [process.execPath, mainFixture, ...args]) =>
  await BackupSchedule.prepare({ ...options(), command });

const copies = () => (existsSync(scene.local) ? readdirSync(scene.local) : []);

describe("the backups of a running server", () => {
  test("run at the schedule, in a process of their own", async () => {
    const backups = await prepare();
    backups?.register();
    expect([...scheduler.crons.keys()]).toEqual(["akan:backup 0 3 * * *"]);
    expect(lines).toEqual([
      "warn AKAN_BACKUP_RECIPIENT is unset, so this snapshot is not encrypted",
      expect.stringContaining(`info Backups go to ${scene.local} at "0 3 * * *", next `),
      expect.stringContaining("warn The backups are on the disk of the database"),
    ]);
    await scheduler.crons.get("akan:backup 0 3 * * *")?.();
    expect(copies()).toHaveLength(1);
    expect(lines.at(-1)).toContain(`is at ${scene.local}, read back whole`);
    expect(lines.at(-1)).toContain("2 uploads listed, not copied");
  });

  test("are told to the error reporter when they fail, without the key of the bucket", async () => {
    const bucket = new BucketStandIn();
    const { accessKeyId, secretAccessKey } = BucketStandIn;
    bucket.refuse = () => BucketStandIn.error(403, "InvalidAccessKeyId", `no ${accessKeyId} with ${secretAccessKey}`);
    const reported: string[] = [];
    ErrorReporting.use((error, { endpoint }) => void reported.push(`${endpoint} ${error.message}`));
    try {
      Object.assign(process.env, bucket.env);
      await (await prepare())?.run();
      await ErrorReporting.flush();
    } finally {
      bucket.stop();
    }
    expect(lines.at(-1)).toContain("error The backup failed: s3://standin/nightly/shop-main did not store");
    expect(reported).toHaveLength(1);
    expect(reported[0]).toStartWith("internal:akan:backup s3://standin/");
    expect([...lines, ...reported].join("\n")).not.toContain(accessKeyId);
    expect([...lines, ...reported].join("\n")).not.toContain(secretAccessKey);
  });

  test("are off, with the reason in the log, when the settings cannot work", async () => {
    process.env.AKAN_BACKUP_SCHEDULE = "at night";
    expect(await prepare()).toBeNull();
    expect(lines).toEqual([expect.stringContaining('No backup will run: AKAN_BACKUP_SCHEDULE="at night"')]);
    lines.length = 0;
    process.env.AKAN_BACKUP_SCHEDULE = "0 3 * * *";
    delete process.env.AKAN_BACKUP_PLAINTEXT;
    expect(await prepare()).toBeNull();
    expect(lines).toEqual([expect.stringContaining("No backup will run: AKAN_BACKUP_RECIPIENT is unset")]);
  });

  test("are off where no main.js is there to make them, rather than start a second server", async () => {
    delete process.env.AKAN_MAIN_FILE;
    expect(await BackupSchedule.prepare(options())).toBeNull();
    expect(lines.at(-1)).toBe("error No backup will run: this server was not started by its main.js, which makes them");
  });

  test("make up for a tick at which no server ran", async () => {
    const backups = await prepare();
    const newest = new Date(2026, 11, 20, 3, 0, 5);
    const at = (date: number, hour: number, minute = 0) => new Date(2026, 11, date, hour, minute);
    expect(await backups?.isMissed()).toBe(true);
    const dir = path.join(scene.local, BackupId.at(newest));
    mkdirSync(dir, { recursive: true });
    expect(await backups?.isMissed(at(20, 9))).toBe(true);
    writeFileSync(path.join(dir, "manifest.json"), "{}");
    expect(await backups?.isMissed(at(20, 9))).toBe(false);
    expect(await backups?.isMissed(at(21, 3, 5))).toBe(false);
    expect(await backups?.isMissed(at(21, 3, 11))).toBe(true);
    mkdirSync(path.join(scene.local, `${SqliteSnapshot.stagingOwner()}-abc`));
    expect(await backups?.isMissed(at(21, 3, 11))).toBe(false);
  });

  test("end with the server, and leave no unencrypted copy", async () => {
    const holding = `const { mkdirSync, writeFileSync } = require("node:fs"); mkdirSync(process.argv[1] + "-abc", { recursive: true }); writeFileSync(process.argv[1] + "-abc/shop-main.db", "rows"); setInterval(() => {}, 1000)`;
    const { hostname } = await import("node:os");
    const backups = await prepare(() => {
      const owner = SqliteSnapshot.stagingOwner(hostname(), 0).replace(/\.0\./, ".PID.");
      const code = `process.argv[1] = process.argv[1].replace("PID", String(process.pid)); ${holding}`;
      return [process.execPath, "-e", code, path.join(scene.local, owner)];
    });
    backups?.register();
    const run = backups?.run();
    await until(() => copies().length > 0);
    await scheduler.destroys.get("akan:backup")?.();
    expect(await run).toBeNull();
    expect(copies()).toEqual([]);
    expect(lines.at(-1)).toContain("warn The server stops in the middle of a backup");
    expect(await backups?.run()).toBeNull();
    expect(copies()).toEqual([]);
  });
});
