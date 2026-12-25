import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resetEnvCache } from "../../base/baseEnv";
import { TestFolders } from "../../test/testFolders";

const names = [
  "AKAN_BACKUP_SCHEDULE",
  "AKAN_BACKUP_TARGET",
  "AKAN_BACKUP_KEEP",
  "AKAN_BACKUP_HASH_MINUTES",
  "AKAN_BACKUP_RECIPIENT",
  "AKAN_BACKUP_PLAINTEXT",
  "AKAN_BACKUP_S3_ENDPOINT",
  "AKAN_BACKUP_S3_REGION",
  "AKAN_BACKUP_S3_ACCESS_KEY_ID",
  "AKAN_BACKUP_S3_SECRET_ACCESS_KEY",
  "AKAN_OPS_INSTANCE",
  "AKAN_OPS_SNAPSHOT_DIR",
  "AKAN_WORKSPACE_ROOT",
  "AKAN_PREVIEW",
  "AWS_SESSION_TOKEN",
];

//* An app's folder with a database and two uploads, and the env that names it, for one test at a time.
export class BackupScene {
  readonly root = TestFolders.make("akan-backup").dir;
  readonly main = path.join(this.root, "sqlite", "shop-main.db");
  readonly sources = { main: this.main, solid: null };
  readonly uploads = {
    public: path.join(this.root, "local", "shop", "backend"),
    private: path.join(this.root, "local", "shop", "server-private"),
  };
  readonly #saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  constructor(env: Record<string, string> = {}) {
    for (const name of names) delete process.env[name];
    Object.assign(process.env, {
      AKAN_PUBLIC_APP_NAME: "shop",
      AKAN_PUBLIC_REPO_NAME: "akan",
      AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
      AKAN_PUBLIC_ENV: "main",
      AKAN_PUBLIC_OPERATION_MODE: "edge",
      AKAN_DATABASE_MODE: "single",
      AKAN_WORKSPACE_ROOT: this.root,
      AKAN_BACKUP_PLAINTEXT: "1",
      ...env,
    });
    resetEnvCache();
    mkdirSync(path.dirname(this.main), { recursive: true });
    const db = new Database(this.main, { create: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    db.run("INSERT INTO t (v) VALUES ('kept')");
    db.close();
    this.upload("public", "images/a.jpg", "picture a");
    this.upload("private", "private/contract.pdf", "a contract");
  }

  upload(access: "public" | "private", key: string, content: string) {
    const file = path.join(this.uploads[access], key);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    return file;
  }

  get local() {
    return BackupScene.placeIn(path.join(this.root, "sqlite", "snapshots", "scheduled"));
  }

  /** The folder one server made for its backups; its name ends on the server's own. */
  static placeIn(dir: string) {
    const names = existsSync(dir) ? readdirSync(dir) : [];
    return path.join(dir, names.find((name) => /^shop-main-[0-9a-f]{8}$/.test(name)) ?? "no-server-was-here");
  }

  close() {
    for (const [name, value] of Object.entries(this.#saved))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    delete process.env.AKAN_DATABASE_MODE;
    resetEnvCache();
  }
}
