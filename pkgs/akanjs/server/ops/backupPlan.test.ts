import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { resetEnvCache } from "../../base/baseEnv";
import { BackupPlan } from "./backupPlan";
import { BackupScene } from "./backupScene.fixture";
import { BucketStandIn } from "./bucketStandIn.fixture";

const bucket = {
  AKAN_BACKUP_TARGET: "s3://copies/shop/nightly/",
  AKAN_BACKUP_S3_ENDPOINT: "https://store.example.com",
  AKAN_BACKUP_S3_ACCESS_KEY_ID: BucketStandIn.accessKeyId,
  AKAN_BACKUP_S3_SECRET_ACCESS_KEY: BucketStandIn.secretAccessKey,
};

let scene: BackupScene;
beforeEach(() => {
  scene = new BackupScene();
});
afterEach(() => scene.close());

const planOf = async (env: Record<string, string | undefined> = {}) => await BackupPlan.fromEnv(scene.sources, env);
const refusalOf = async (env: Record<string, string | undefined>) =>
  await planOf(env).then(
    () => "",
    (error: Error) => error.message,
  );

describe("the settings of a backup", () => {
  test("keep seven beside the database when nothing else is said", async () => {
    const plan = await planOf();
    const place = path.join(scene.root, "sqlite", "snapshots", "scheduled", `shop-main-${plan.ledger.line}`);
    expect([plan.place, plan.keep, plan.target]).toEqual([place, 7, null]);
    expect(await plan.isBesideDatabase(scene.sources)).toBe(true);
  });

  test("give each app, environment, instance and server a place of its own in a shared folder or bucket", async () => {
    const shared = path.join(scene.root, "shared");
    mkdirSync(shared);
    const { place, ledger } = await planOf({ AKAN_BACKUP_TARGET: shared });
    expect(place).toBe(path.join(shared, `shop-main-${ledger.line}`));
    expect((await planOf({ AKAN_BACKUP_TARGET: shared, AKAN_OPS_INSTANCE: "gate/2" })).place).toBe(
      path.join(shared, `shop-main-gate_2-${ledger.line}`),
    );
    expect((await planOf(bucket)).place).toBe(`s3://copies/shop/nightly/shop-main-${ledger.line}`);
  });

  test("leave no ledger where there is no database", async () => {
    const sources = { main: path.join(scene.root, "missing.db"), solid: null };
    await expect(BackupPlan.fromEnv(sources, {})).rejects.toThrow("there is no database at");
    expect(readdirSync(scene.root)).not.toContain("missing.db.backups.jsonl");
  });

  test("read uploads for a while, and never beyond half the way to the next backup", async () => {
    const minutes = async (env: Record<string, string>) =>
      Math.round((((await planOf(env)).hashUntil(env) - Date.now()) / 60_000) * 10) / 10;
    expect(await minutes({})).toBe(10);
    expect(Math.abs(await minutes({ AKAN_BACKUP_HASH_MINUTES: "0" }))).toBe(0);
    expect(await minutes({ AKAN_BACKUP_SCHEDULE: "*/2 * * * *" })).toBeLessThanOrEqual(1);
    expect(await refusalOf({ AKAN_BACKUP_HASH_MINUTES: "all" })).toContain('AKAN_BACKUP_HASH_MINUTES="all"');
  });

  test("refuse a folder that is not there, as that of a disk nobody mounted", async () => {
    const missing = path.join(scene.root, "usb");
    expect(await refusalOf({ AKAN_BACKUP_TARGET: missing })).toContain(`make or mount ${missing}`);
  });

  test("refuse a number of copies they cannot read rather than remove by a default", async () => {
    expect(await refusalOf({ AKAN_BACKUP_KEEP: "30d" })).toContain('AKAN_BACKUP_KEEP="30d"');
    expect((await planOf({ AKAN_BACKUP_KEEP: "30" })).keep).toBe(30);
    expect((await planOf({ AKAN_BACKUP_KEEP: "0" })).keep).toBe(Number.POSITIVE_INFINITY);
  });

  test("name what a bucket still lacks, and never repeat a target with a key or a signature in it", async () => {
    const { AKAN_BACKUP_S3_SECRET_ACCESS_KEY: _secret, ...half } = bucket;
    expect(await refusalOf(half)).toContain("needs AKAN_BACKUP_S3_SECRET_ACCESS_KEY");
    expect(await refusalOf({ ...bucket, AKAN_BACKUP_S3_ENDPOINT: "" })).toContain("AKAN_BACKUP_S3_REGION");
    for (const target of [
      "s3://id:topsecret@copies/shop",
      "https://copies.example.com/x?X-Amz-Signature=topsecret",
      "s3://copies/../topsecret",
    ]) {
      const refusal = await refusalOf({ ...bucket, AKAN_BACKUP_TARGET: target });
      expect(refusal).toContain("AKAN_BACKUP_TARGET takes a folder or s3://");
      expect(refusal).not.toContain("topsecret");
    }
  });

  test("send no unencrypted database over plain http", async () => {
    const plain = { ...bucket, AKAN_BACKUP_S3_ENDPOINT: "http://minio:9000" };
    expect(await refusalOf(plain)).toContain("plain http");
    expect(await refusalOf({ ...plain, AKAN_BACKUP_RECIPIENT: "age1x" })).toBe("");
  });

  test("keep another service's session token from the bucket", async () => {
    const plan = await planOf(bucket);
    expect(() => plan.assertAlone({ AWS_SESSION_TOKEN: "x" })).toThrow("AWS_SESSION_TOKEN is set");
    expect(() => plan.assertAlone({})).not.toThrow();
    expect(BackupPlan.withoutForeignTokens({ A: "1", AWS_SESSION_TOKEN: "x", S3_SESSION_TOKEN: "y" })).toEqual({
      A: "1",
    });
  });

  test("say that Postgres is backed up elsewhere", async () => {
    process.env.AKAN_DATABASE_MODE = "cluster";
    resetEnvCache();
    expect(await refusalOf({})).toContain("pg_dump");
  });

  test("tell a schedule from a mistake", () => {
    expect(BackupPlan.scheduleOf({})).toBeNull();
    expect(BackupPlan.scheduleOf({ AKAN_BACKUP_SCHEDULE: " 0 3 * * * " })?.schedule).toBe("0 3 * * *");
    expect(() => BackupPlan.scheduleOf({ AKAN_BACKUP_SCHEDULE: "nightly" })).toThrow("is no schedule");
    expect(() => BackupPlan.scheduleOf({ AKAN_BACKUP_SCHEDULE: "0 0 31 2 *" })).toThrow("never comes");
  });
});
