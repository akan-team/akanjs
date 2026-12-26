import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BackupId } from "./backupId";
import { BackupPlan } from "./backupPlan";
import { BackupRun } from "./backupRun";
import { BackupScene } from "./backupScene.fixture";
import { BucketStandIn } from "./bucketStandIn.fixture";
import { FolderTarget } from "./folderTarget";
import { SnapshotRestore } from "./snapshotRestore";

let scene: BackupScene;
beforeEach(() => {
  scene = new BackupScene();
});
afterEach(() => scene.close());

const day = (date: number) => new Date(`2026-12-${String(date).padStart(2, "0")}T03:00:00.000Z`);
const idOf = (date: number) => BackupId.at(day(date));

const backUp = async (date: number, env: Record<string, string>, freeBytes?: () => Promise<number | null>) =>
  await BackupRun.run({
    plan: await BackupPlan.fromEnv(scene.sources, env),
    sources: scene.sources,
    encryptor: null,
    now: day(date),
    freeBytes,
  });

const messageOf = async (run: Promise<unknown>) =>
  await run.then(
    () => "",
    (error: Error) => error.message,
  );

const entriesOf = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);

const breakDatabase = () => {
  const bytes = readFileSync(scene.main);
  bytes.fill(0xff, 4096, 4096 + 200);
  writeFileSync(scene.main, bytes);
};

describe("a backup beside the database", () => {
  test("keeps the newest few, each a whole one that a restore takes", async () => {
    for (const date of [1, 2, 3]) await backUp(date, { AKAN_BACKUP_KEEP: "2" });
    expect(entriesOf(scene.local)).toEqual([idOf(2), idOf(3)]);
    const manifestPath = path.join(scene.local, idOf(3), "manifest.json");
    const target = path.join(scene.root, "restored.db");
    await SnapshotRestore.run({ manifestPath, sources: { main: target, solid: null } });
    expect(existsSync(target)).toBe(true);
  });

  test("removes no older one, and leaves nothing, when the disk has no room", async () => {
    await backUp(1, { AKAN_BACKUP_KEEP: "1" });
    const refusal = await messageOf(backUp(2, { AKAN_BACKUP_KEEP: "1" }, async () => 1_000));
    expect(refusal).toContain("0.0 MB are free. No older copy was removed");
    expect(entriesOf(scene.local)).toEqual([idOf(1)]);
  });

  test("removes no older one when the database itself is damaged, and keeps no damaged copy", async () => {
    await backUp(1, { AKAN_BACKUP_KEEP: "1" });
    breakDatabase();
    expect(await messageOf(backUp(2, { AKAN_BACKUP_KEEP: "1" }))).toContain("the database itself is damaged");
    expect(entriesOf(scene.local)).toEqual([idOf(1)]);
  });

  test("leaves a snapshot somebody took by hand alone", async () => {
    mkdirSync(path.join(scene.root, "sqlite", "snapshots", "before-deploy"), { recursive: true });
    await backUp(1, { AKAN_BACKUP_KEEP: "1" });
    mkdirSync(path.join(scene.local, "mine"));
    for (const date of [2, 3]) await backUp(date, { AKAN_BACKUP_KEEP: "1" });
    expect(entriesOf(scene.local)).toEqual([idOf(3), "mine"]);
    expect(entriesOf(path.join(scene.root, "sqlite", "snapshots"))).toEqual(["before-deploy", "scheduled"]);
  });
});

describe("a backup to a folder", () => {
  test("lands there whole, and only the newest stays beside the database", async () => {
    const usb = path.join(scene.root, "usb");
    mkdirSync(usb);
    for (const date of [1, 2, 3]) await backUp(date, { AKAN_BACKUP_TARGET: usb, AKAN_BACKUP_KEEP: "2" });
    const there = BackupScene.placeIn(usb);
    expect(entriesOf(there)).toEqual([idOf(2), idOf(3)]);
    expect(entriesOf(path.join(there, idOf(3)))).toEqual(["manifest.json", "shop-main.db.gz"]);
    expect(entriesOf(scene.local)).toEqual([idOf(3)]);
  });

  test("keeps nothing of a file added to it that did not arrive whole", async () => {
    const usb = path.join(scene.root, "usb");
    mkdirSync(usb);
    const { dir } = await backUp(1, { AKAN_BACKUP_TARGET: usb });
    const there = BackupScene.placeIn(usb);
    const added = new FolderTarget(there).add(idOf(1), dir, [{ name: "shop-main.db.gz", sha256: "of other bytes" }]);
    expect(await messageOf(added)).toContain("is not what was written there");
    expect(entriesOf(path.join(there, idOf(1)))).toEqual(["manifest.json", "shop-main.db.gz"]);
  });

  test.skipIf(process.platform === "win32")(
    "keeps an older one, and names it, when nobody can tell whether it is whole",
    async () => {
      const usb = path.join(scene.root, "usb");
      mkdirSync(usb);
      const env = { AKAN_BACKUP_TARGET: usb, AKAN_BACKUP_KEEP: "7" };
      await backUp(1, env);
      const there = BackupScene.placeIn(usb);
      const manifest = path.join(there, idOf(1), "manifest.json");
      rmSync(manifest);
      symlinkSync(manifest, manifest);
      const { warnings } = await backUp(4, env);
      expect(entriesOf(there)).toEqual([idOf(1), idOf(4)]);
      expect(warnings.join()).toContain(idOf(1));
    },
  );

  test("does not count one whose manifest went away, so a folder that hiccups costs none of the others", async () => {
    const usb = path.join(scene.root, "usb");
    mkdirSync(usb);
    const env = { AKAN_BACKUP_TARGET: usb, AKAN_BACKUP_KEEP: "2" };
    for (const date of [1, 2]) await backUp(date, env);
    const there = BackupScene.placeIn(usb);
    rmSync(path.join(there, idOf(2), "manifest.json"));
    const report = await backUp(5, env);
    expect(entriesOf(there)).toEqual([idOf(1), idOf(2), idOf(5)]);
    expect(report.removed).toEqual([]);
    expect(report.warnings.join()).toContain(idOf(2));
  });

  test("removes nothing, and moves to a folder of its own, where a backup lies that it did not make", async () => {
    const usb = path.join(scene.root, "usb");
    mkdirSync(usb);
    const env = { AKAN_BACKUP_TARGET: usb, AKAN_BACKUP_KEEP: "1" };
    await backUp(1, env);
    const shared = BackupScene.placeIn(usb);
    mkdirSync(path.join(shared, idOf(2)));
    writeFileSync(path.join(shared, idOf(2), "manifest.json"), "{}");
    const { warnings } = await backUp(3, env);
    expect(entriesOf(shared)).toEqual([idOf(1), idOf(2), idOf(3)]);
    expect(warnings.join()).toContain(
      `${shared} also holds backups this server knows nothing of (1, such as ${idOf(2)})`,
    );
    const next = await backUp(4, env);
    expect(next.place).not.toBe(shared);
    expect(entriesOf(shared)).toHaveLength(3);
  });

  test("counts one that was whole when its run was killed before it could note it", async () => {
    const usb = path.join(scene.root, "usb");
    mkdirSync(usb);
    const env = { AKAN_BACKUP_TARGET: usb, AKAN_BACKUP_KEEP: "2" };
    await backUp(1, env);
    const { ledger, target } = await BackupPlan.fromEnv(scene.sources, env);
    const there = target?.place ?? "";
    await ledger.note(there, idOf(1), "begun");
    expect((await backUp(3, env)).warnings).toEqual([]);
    expect((await ledger.copies(there)).get(idOf(1))).toBe("whole");
    expect((await backUp(4, env)).removed).toEqual([idOf(1)]);
  });

  test("clears what a run left that broke off a day ago, and not the one of a moment ago", async () => {
    const usb = path.join(scene.root, "usb");
    mkdirSync(usb);
    const env = { AKAN_BACKUP_TARGET: usb };
    const { ledger, target } = await BackupPlan.fromEnv(scene.sources, env);
    const there = target?.place ?? "";
    const lately = BackupId.at(new Date(day(4).getTime() - 60 * 60_000));
    for (const id of [idOf(1), lately]) {
      mkdirSync(path.join(there, `.part-${id}`), { recursive: true });
      await ledger.note(there, id, "begun");
    }
    expect((await backUp(4, env)).cleared).toEqual([idOf(1)]);
    expect(entriesOf(there)).toEqual([`.part-${lately}`, idOf(4)]);
  });
});

describe("a backup to a bucket", () => {
  let bucket: BucketStandIn;
  let sleep: Mock<typeof Bun.sleep>;
  beforeEach(() => {
    bucket = new BucketStandIn();
    sleep = spyOn(Bun, "sleep").mockResolvedValue(undefined);
  });
  afterEach(() => {
    bucket.stop();
    sleep.mockRestore();
  });

  const keys = () => [...bucket.objects.keys()].sort();
  const rootOf = async () => (await BackupPlan.fromEnv(scene.sources, bucket.env)).place.replace("s3://standin/", "");

  test("puts the manifest last, reads every file back and then removes the oldest", async () => {
    const root = await rootOf();
    for (const date of [1, 2, 3]) await backUp(date, { ...bucket.env, AKAN_BACKUP_KEEP: "2" });
    expect(keys()).toEqual(
      [2, 3].flatMap((date) => ["manifest.json", "shop-main.db.gz"].map((name) => `${root}/${idOf(date)}/${name}`)),
    );
    const third = bucket.calls.slice(bucket.calls.indexOf(`PUT ${root}/${idOf(3)}/shop-main.db.gz`));
    expect(third.slice(0, 4)).toEqual(
      ["shop-main.db.gz", "manifest.json"].flatMap((name) => [
        `PUT ${root}/${idOf(3)}/${name}`,
        `GET ${root}/${idOf(3)}/${name}`,
      ]),
    );
    expect(third.find((call) => call.startsWith("DELETE"))).toBe(`DELETE ${root}/${idOf(1)}/manifest.json`);
    expect(entriesOf(scene.local)).toEqual([idOf(3)]);
  });

  test("removes nothing when the bucket kept other bytes than it was sent", async () => {
    const root = await rootOf();
    await backUp(1, { ...bucket.env, AKAN_BACKUP_KEEP: "1" });
    bucket.keepAs = (key, bytes) => (key.endsWith(".db.gz") ? bytes.slice(0, -1) : bytes);
    const refusal = await messageOf(backUp(2, { ...bucket.env, AKAN_BACKUP_KEEP: "1" }));
    expect(refusal).toContain("is not what was written there");
    expect(keys()).toContain(`${root}/${idOf(1)}/manifest.json`);
    expect(keys()).not.toContain(`${root}/${idOf(2)}/manifest.json`);
    expect(entriesOf(scene.local)).toEqual([idOf(2)]);
  });

  test("tries again after a failure that passes", async () => {
    //? Bun's client tries a 503 again by itself first, at once.
    bucket.refuse = (method) =>
      method === "PUT" && !sleep.mock.calls.length ? BucketStandIn.error(503, "SlowDown", "later") : undefined;
    expect((await backUp(1, bucket.env)).id).toBe(idOf(1));
    expect(sleep.mock.calls).toEqual([[2_000]]);
  });

  test("tells why it was refused without the key the store repeats", async () => {
    const { accessKeyId, secretAccessKey } = BucketStandIn;
    bucket.refuse = () =>
      BucketStandIn.error(403, "InvalidAccessKeyId", `no ${accessKeyId}, signed with ${secretAccessKey}`);
    const refusal = await messageOf(backUp(1, bucket.env));
    expect(refusal).toContain("did not store shop-main.db.gz: InvalidAccessKeyId: no …, signed with …");
    expect(refusal).not.toContain(accessKeyId);
    expect(sleep).not.toHaveBeenCalled();
  });

  test("is done, with a word about it, when the key may not remove the old ones", async () => {
    await backUp(1, { ...bucket.env, AKAN_BACKUP_KEEP: "1" });
    bucket.refuse = (method) =>
      method === "DELETE" ? BucketStandIn.error(403, "AccessDenied", "not allowed") : undefined;
    const report = await backUp(2, { ...bucket.env, AKAN_BACKUP_KEEP: "1" });
    expect(report.removed).toEqual([]);
    expect(report.warnings.join()).toContain("the backup is safe, but older ones were not removed");
    bucket.calls.length = 0;
    await backUp(3, { ...bucket.env, AKAN_BACKUP_KEEP: "0" });
    expect(bucket.calls.filter((call) => !call.startsWith("PUT") && !call.startsWith("GET nightly"))).toEqual([]);
  });

  test("takes a file larger than one part", async () => {
    const noise = Buffer.alloc(12 * 1024 * 1024);
    for (let at = 0; at < noise.length; at += 65_536) crypto.getRandomValues(noise.subarray(at, at + 65_536));
    const db = new Database(scene.main);
    db.run("INSERT INTO t (v) VALUES (?)", [noise.toString("latin1")]);
    db.close();
    const { bytes } = await backUp(1, bucket.env);
    expect(bytes).toBeGreaterThan(12 * 1024 * 1024);
    expect(bucket.calls.some((call) => call.startsWith("POST"))).toBe(true);
  });
});
