import { afterEach, describe, expect, spyOn, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { Logger } from "akanjs/common";
import { RawDocumentTable } from "akanjs/service";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import { TestFolders } from "../../test/testFolders";
import type { AkanServer } from "../akanServer";
import { migration } from "./migrationDefinition";
import type { MigrationEntry } from "./migrationRunner";
import { Migrations } from "./migrations";

const id = "202612250100_ticketHeading";
const entries: MigrationEntry[] = [
  { id, checksum: "c1", load: async () => ({ default: migration("Changes rows").apply(() => undefined) }) },
];

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the time a migration's file came, as a disk gives it (${kind})`, () => {
    const opened: SqlDriver[] = [];
    const keys = ["AKAN_REPLICA_IDX", "AKAN_COMMAND_TYPE", "AKAN_DEV_MIGRATIONS", "AKAN_PUBLIC_APP_NAME"] as const;
    const kept = keys.map((key) => [key, process.env[key]] as const);
    const folder = TestFolders.make("akan-migration-arrival");
    afterEach(async () => {
      for (const [key, value] of kept)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      for (const driver of opened.splice(0)) await driver.close();
      await folder.remove();
    });

    test("names a migration by a time with a part of a millisecond in it", async () => {
      const driver = await ConformanceEnv.openSqlDriver(kind);
      opened.push(driver);
      const ts = driver.dialect.timestampType();
      await driver.database
        .getConnection()
        .execute(
          `CREATE TABLE "ticket" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" ${ts} NOT NULL, "updatedAt" ${ts} NOT NULL, "removedAt" ${ts}, "_doc" ${driver.dialect.docColumnType()} NOT NULL)`,
        );
      const createdAt = Date.now() - 60_000;
      await new RawDocumentTable("ticket", () => driver.database.getConnection(), driver.dialect).insert({
        id: "a1",
        createdAt,
        updatedAt: createdAt,
        removedAt: null,
        _doc: {},
      });
      const file = path.join(folder.dir, `${id}.ts`);
      await Bun.write(file, "export default {};\n");
      fs.utimesSync(file, new Date(), Date.now() / 1000 + 0.0004321);
      const { mtimeMs } = fs.statSync(file);
      expect(Number.isInteger(mtimeMs)).toBe(false);
      process.env.AKAN_COMMAND_TYPE = "start";
      process.env.AKAN_DEV_MIGRATIONS = JSON.stringify({ [id]: mtimeMs });

      const lines: string[] = [];
      const spies = (["warn", "verbose"] as const).map((level) =>
        spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
          lines.push(`${level}: ${String(message)}`);
        }),
      );
      try {
        await new Migrations(entries).tellPending({ get: () => driver.database } as unknown as AkanServer);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(lines).toEqual([expect.stringContaining(`1 migration is not applied to this database: ${id}`)]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("migration arrivals")) describeDriver(kind);
