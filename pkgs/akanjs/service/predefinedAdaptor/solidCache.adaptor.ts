import { AkanError } from "akanjs/base";
import { adapt } from "../adapt";
import type { CacheAdaptor, CacheSetOptions, CacheValue } from "./cache.adaptor";
import { SolidDatabase } from "./solidDatabase";
import {
  decodeSolidValue,
  encodeSolidValue,
  getSolidConfig,
  type SolidConfig,
  type SolidEnv,
  type SolidValueType,
  toEpochMs,
} from "./solidSqlite";

type CacheRow = { value: string | Buffer | null; valueType: SolidValueType; expiresAt: number | null };
type CacheEntryRow = CacheRow & { subKey: string };

const CACHE_TABLES = ["_akan_solid_cache", "_akan_solid_cache_hash"] as const;
const SWEEP_BATCH = 1000;
//? What Redis counts on from: a number, or a text that spells one. `json_type` fails on a text that is not JSON.
const IS_COUNTER = `CASE
  WHEN "valueType" = 'number' THEN 1
  WHEN "valueType" = 'string' AND json_valid("value") THEN json_type("value") IN ('integer', 'real')
  ELSE 0 END`;
const CACHE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS "_akan_solid_cache" (
    "topic" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" BLOB NOT NULL,
    "valueType" TEXT NOT NULL,
    "expiresAt" INTEGER,
    "createdAt" INTEGER NOT NULL,
    "updatedAt" INTEGER NOT NULL,
    PRIMARY KEY ("topic", "key")
  )`,
  `CREATE TABLE IF NOT EXISTS "_akan_solid_cache_hash" (
    "topic" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "subKey" TEXT NOT NULL,
    "value" BLOB NOT NULL,
    "valueType" TEXT NOT NULL,
    "expiresAt" INTEGER,
    "createdAt" INTEGER NOT NULL,
    "updatedAt" INTEGER NOT NULL,
    PRIMARY KEY ("topic", "key", "subKey")
  )`,
  ...CACHE_TABLES.map(
    (table) =>
      `CREATE INDEX IF NOT EXISTS "${table}_expiry_idx" ON "${table}" ("expiresAt") WHERE "expiresAt" IS NOT NULL`,
  ),
];

export class SolidCache
  extends adapt("solidCache", ({ env }) => ({
    config: env((env: SolidEnv) => getSolidConfig(env)),
  }))
  implements CacheAdaptor
{
  #file!: SolidDatabase;
  #cleanupTimer: Timer | null = null;
  #sweeping: boolean = false;
  #closed: boolean = false;

  override async onInit() {
    this.#file = await SolidDatabase.open(this.config as Required<SolidConfig>, CACHE_SCHEMA);
    this.#cleanupTimer = setInterval(() => this.#startCleanup(), this.config.cleanupIntervalMs);
    this.#startCleanup();
  }

  override async onDestroy() {
    this.#closed = true;
    if (this.#cleanupTimer) clearInterval(this.#cleanupTimer);
    await this.#file?.close();
  }

  async set(topic: string, key: string, value: CacheValue, option: CacheSetOptions = {}) {
    const encoded = encodeSolidValue(value);
    await this.#file.write((db, now) =>
      db
        .query(
          `INSERT INTO "_akan_solid_cache" ("topic", "key", "value", "valueType", "expiresAt", "createdAt", "updatedAt")
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT("topic", "key") DO UPDATE SET
          "value" = excluded."value",
          "valueType" = excluded."valueType",
          "expiresAt" = excluded."expiresAt",
          "updatedAt" = excluded."updatedAt"`,
        )
        .run(topic, key, encoded.value, encoded.type, toEpochMs(option.expireAt), now, now),
    );
  }

  async get<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<T | undefined> {
    const row = (await this.#file.read((db) =>
      db
        .query(`SELECT "value", "valueType", "expiresAt" FROM "_akan_solid_cache" WHERE "topic" = ? AND "key" = ?`)
        .get(topic, key),
    )) as CacheRow | null;
    if (!row) return undefined;
    if (row.expiresAt !== null && row.expiresAt <= Date.now()) {
      this.#file.tidy((db, now) =>
        db
          .query(`DELETE FROM "_akan_solid_cache" WHERE "topic" = ? AND "key" = ? AND "expiresAt" <= ?`)
          .run(topic, key, now),
      );
      return undefined;
    }
    return decodeSolidValue<T>(row.valueType, row.value);
  }

  async delete(topic: string, key: string) {
    await this.#file.write((db) =>
      db.query(`DELETE FROM "_akan_solid_cache" WHERE "topic" = ? AND "key" = ?`).run(topic, key),
    );
  }

  async getDel<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<T | undefined> {
    const row = (await this.#file.write((db) =>
      db
        .query(
          `DELETE FROM "_akan_solid_cache" WHERE "topic" = ? AND "key" = ? RETURNING "value", "valueType", "expiresAt"`,
        )
        .get(topic, key),
    )) as CacheRow | null;
    if (!row || (row.expiresAt !== null && row.expiresAt <= Date.now())) return undefined;
    return decodeSolidValue<T>(row.valueType, row.value);
  }

  async setIfAbsent(topic: string, key: string, value: CacheValue, option: CacheSetOptions = {}) {
    const encoded = encodeSolidValue(value);
    const { changes } = await this.#file.write((db, now) =>
      db
        .query(
          `INSERT INTO "_akan_solid_cache" ("topic", "key", "value", "valueType", "expiresAt", "createdAt", "updatedAt")
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT("topic", "key") DO UPDATE SET
          "value" = excluded."value",
          "valueType" = excluded."valueType",
          "expiresAt" = excluded."expiresAt",
          "createdAt" = excluded."createdAt",
          "updatedAt" = excluded."updatedAt"
         WHERE "expiresAt" IS NOT NULL AND "expiresAt" <= ?6`,
        )
        .run(topic, key, encoded.value, encoded.type, toEpochMs(option.expireAt), now),
    );
    return changes > 0;
  }

  async incr(topic: string, key: string, by = 1, option: CacheSetOptions = {}) {
    const live = `"expiresAt" IS NULL OR "expiresAt" > ?5`;
    const row = (await this.#file.write((db, now) =>
      db
        .query(
          `INSERT INTO "_akan_solid_cache" ("topic", "key", "value", "valueType", "expiresAt", "createdAt", "updatedAt")
         VALUES (?1, ?2, CAST(?3 AS TEXT), 'number', ?4, ?5, ?5)
         ON CONFLICT("topic", "key") DO UPDATE SET
          "value" = CASE WHEN ${live} THEN CAST(CAST("value" AS TEXT) + ?3 AS TEXT) ELSE excluded."value" END,
          "valueType" = 'number',
          "expiresAt" = CASE WHEN ${live} THEN "expiresAt" ELSE excluded."expiresAt" END,
          "updatedAt" = ?5
         WHERE NOT (${live}) OR ${IS_COUNTER}
         RETURNING "value"`,
        )
        .get(topic, key, by, toEpochMs(option.expireAt), now),
    )) as { value: string } | null;
    return SolidCache.#countOf(row, topic);
  }

  async acquireLease(topic: string, key: string, owner: string, ttlMs: number) {
    const { changes } = await this.#file.write((db, now) =>
      db
        .query(
          `INSERT INTO "_akan_solid_cache" ("topic", "key", "value", "valueType", "expiresAt", "createdAt", "updatedAt")
         VALUES (?1, ?2, ?3, 'string', ?4, ?5, ?5)
         ON CONFLICT("topic", "key") DO UPDATE SET
          "value" = excluded."value",
          "valueType" = 'string',
          "expiresAt" = excluded."expiresAt",
          "updatedAt" = excluded."updatedAt"
         WHERE "value" = excluded."value" OR ("expiresAt" IS NOT NULL AND "expiresAt" <= ?5)`,
        )
        .run(topic, key, owner, now + ttlMs, now),
    );
    return changes > 0;
  }

  async renewLease(topic: string, key: string, owner: string, ttlMs: number) {
    const { changes } = await this.#file.write((db, now) =>
      db
        .query(
          `UPDATE "_akan_solid_cache" SET "expiresAt" = ?1, "updatedAt" = ?2
         WHERE "topic" = ?3 AND "key" = ?4 AND "value" = ?5 AND ("expiresAt" IS NULL OR "expiresAt" > ?2)`,
        )
        .run(now + ttlMs, now, topic, key, owner),
    );
    return changes > 0;
  }

  async releaseLease(topic: string, key: string, owner: string) {
    await this.#file.write((db) =>
      db
        .query(`DELETE FROM "_akan_solid_cache" WHERE "topic" = ? AND "key" = ? AND "value" = ?`)
        .run(topic, key, owner),
    );
  }

  async hset(topic: string, key: string, subKey: string, value: CacheValue, option: CacheSetOptions = {}) {
    const encoded = encodeSolidValue(value);
    await this.#file.write((db, now) =>
      db
        .query(
          `INSERT INTO "_akan_solid_cache_hash" ("topic", "key", "subKey", "value", "valueType", "expiresAt", "createdAt", "updatedAt")
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT("topic", "key", "subKey") DO UPDATE SET
          "value" = excluded."value",
          "valueType" = excluded."valueType",
          "expiresAt" = excluded."expiresAt",
          "updatedAt" = excluded."updatedAt"`,
        )
        .run(topic, key, subKey, encoded.value, encoded.type, toEpochMs(option.expireAt), now, now),
    );
  }

  async hget<T extends CacheValue = CacheValue>(topic: string, key: string, subKey: string): Promise<T | undefined> {
    const row = (await this.#file.read((db) =>
      db
        .query(
          `SELECT "value", "valueType", "expiresAt" FROM "_akan_solid_cache_hash" WHERE "topic" = ? AND "key" = ? AND "subKey" = ?`,
        )
        .get(topic, key, subKey),
    )) as CacheRow | null;
    if (!row) return undefined;
    if (row.expiresAt !== null && row.expiresAt <= Date.now()) {
      this.#file.tidy((db, now) =>
        db
          .query(
            `DELETE FROM "_akan_solid_cache_hash" WHERE "topic" = ? AND "key" = ? AND "subKey" = ? AND "expiresAt" <= ?`,
          )
          .run(topic, key, subKey, now),
      );
      return undefined;
    }
    return decodeSolidValue<T>(row.valueType, row.value);
  }

  async hdelete(topic: string, key: string, subKey: string): Promise<void> {
    await this.#file.write((db) =>
      db
        .query(`DELETE FROM "_akan_solid_cache_hash" WHERE "topic" = ? AND "key" = ? AND "subKey" = ?`)
        .run(topic, key, subKey),
    );
  }

  async hkeys(topic: string, key: string): Promise<string[]> {
    const rows = (await this.#file.read((db, now) =>
      db
        .query(
          `SELECT "subKey" FROM "_akan_solid_cache_hash"
         WHERE "topic" = ? AND "key" = ? AND ("expiresAt" IS NULL OR "expiresAt" > ?) ORDER BY "subKey" ASC`,
        )
        .all(topic, key, now),
    )) as { subKey: string }[];
    return rows.map((row) => row.subKey);
  }

  async hentries<T extends CacheValue = CacheValue>(topic: string, key: string): Promise<[string, T][]> {
    const rows = (await this.#file.read((db, now) =>
      db
        .query(
          `SELECT "subKey", "value", "valueType", "expiresAt" FROM "_akan_solid_cache_hash"
         WHERE "topic" = ? AND "key" = ? AND ("expiresAt" IS NULL OR "expiresAt" > ?) ORDER BY "subKey" ASC`,
        )
        .all(topic, key, now),
    )) as CacheEntryRow[];
    return rows.map((row) => [row.subKey, decodeSolidValue<T>(row.valueType, row.value) as T]);
  }

  async hclear(topic: string, key: string): Promise<void> {
    await this.#file.write((db) =>
      db.query(`DELETE FROM "_akan_solid_cache_hash" WHERE "topic" = ? AND "key" = ?`).run(topic, key),
    );
  }

  async hgetDel<T extends CacheValue = CacheValue>(topic: string, key: string, subKey: string): Promise<T | undefined> {
    const row = (await this.#file.write((db) =>
      db
        .query(
          `DELETE FROM "_akan_solid_cache_hash" WHERE "topic" = ? AND "key" = ? AND "subKey" = ?
         RETURNING "value", "valueType", "expiresAt"`,
        )
        .get(topic, key, subKey),
    )) as CacheRow | null;
    if (!row || (row.expiresAt !== null && row.expiresAt <= Date.now())) return undefined;
    return decodeSolidValue<T>(row.valueType, row.value);
  }

  async hsetIfAbsent(topic: string, key: string, subKey: string, value: CacheValue, option: CacheSetOptions = {}) {
    const encoded = encodeSolidValue(value);
    const { changes } = await this.#file.write((db, now) =>
      db
        .query(
          `INSERT INTO "_akan_solid_cache_hash" ("topic", "key", "subKey", "value", "valueType", "expiresAt", "createdAt", "updatedAt")
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT("topic", "key", "subKey") DO UPDATE SET
          "value" = excluded."value",
          "valueType" = excluded."valueType",
          "expiresAt" = excluded."expiresAt",
          "createdAt" = excluded."createdAt",
          "updatedAt" = excluded."updatedAt"
         WHERE "expiresAt" IS NOT NULL AND "expiresAt" <= ?7`,
        )
        .run(topic, key, subKey, encoded.value, encoded.type, toEpochMs(option.expireAt), now),
    );
    return changes > 0;
  }

  async hincr(topic: string, key: string, subKey: string, by = 1, option: CacheSetOptions = {}) {
    const live = `"expiresAt" IS NULL OR "expiresAt" > ?6`;
    const row = (await this.#file.write((db, now) =>
      db
        .query(
          `INSERT INTO "_akan_solid_cache_hash" ("topic", "key", "subKey", "value", "valueType", "expiresAt", "createdAt", "updatedAt")
         VALUES (?1, ?2, ?3, CAST(?4 AS TEXT), 'number', ?5, ?6, ?6)
         ON CONFLICT("topic", "key", "subKey") DO UPDATE SET
          "value" = CASE WHEN ${live} THEN CAST(CAST("value" AS TEXT) + ?4 AS TEXT) ELSE excluded."value" END,
          "valueType" = 'number',
          "expiresAt" = CASE WHEN ${live} THEN "expiresAt" ELSE excluded."expiresAt" END,
          "updatedAt" = ?6
         WHERE NOT (${live}) OR ${IS_COUNTER}
         RETURNING "value"`,
        )
        .get(topic, key, subKey, by, toEpochMs(option.expireAt), now),
    )) as { value: string } | null;
    return SolidCache.#countOf(row, topic);
  }

  static #countOf(row: { value: string } | null, topic: string) {
    if (row) return Number(row.value);
    throw new AkanError(
      "cacheValueNotNumber",
      `The value cached in "${topic}" is not a number, so it was left as it is.`,
    );
  }

  #startCleanup() {
    if (this.#sweeping) return;
    this.#sweeping = true;
    void this.#cleanup()
      .catch((error: unknown) => {
        if (this.#closed) return;
        this.logger.warn(`Solid cache cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        this.#sweeping = false;
      });
  }

  //* Batched and yielding: SQLite has one writer, and bun:sqlite runs each DELETE synchronously on the event loop.
  async #cleanup() {
    for (const table of CACHE_TABLES)
      while (!this.#closed) {
        const { changes } = await this.#file.write((db, now) =>
          db
            .query(
              `DELETE FROM "${table}" WHERE rowid IN (
               SELECT rowid FROM "${table}" WHERE "expiresAt" IS NOT NULL AND "expiresAt" <= ? LIMIT ${SWEEP_BATCH}
             )`,
            )
            .run(now),
        );
        if (changes < SWEEP_BATCH) break;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
  }
}
