import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Logger } from "akanjs/common";
import { RawDocumentTable } from "akanjs/service";
import { ConformanceEnv, type SqlDriver, type SqlDriverKind } from "../../test/conformance";
import type { AkanServer } from "../akanServer";
import { migration } from "./migrationDefinition";
import type { MigrationEntry } from "./migrationRunner";
import { Migrations } from "./migrations";

const heading = "202612250100_ticketHeading";
const priority = "202612250200_ticketPriority";
const report = "202612250300_ticketReport";
const writtenAt = Date.UTC(2026, 11, 25, 1);
const hour = 3_600_000;

const setsNothing = migration("Changes rows").apply(() => undefined);
const onlyReports = migration("Counts rows").plan(() => ({ summary: {} }));
const entryOf = (id: string, definition: unknown = setsNothing): MigrationEntry => ({
  id,
  checksum: "c1",
  load: async () => ({ default: definition }),
});

const describeDriver = (kind: SqlDriverKind) => {
  describe(`what a server says of migrations not applied (${kind})`, () => {
    const opened: SqlDriver[] = [];
    const keys = ["AKAN_REPLICA_IDX", "AKAN_COMMAND_TYPE", "AKAN_DEV_MIGRATIONS", "AKAN_PUBLIC_APP_NAME"] as const;
    const kept = keys.map((key) => [key, process.env[key]] as const);
    afterEach(async () => {
      for (const [key, value] of kept)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      for (const driver of opened.splice(0)) await driver.close();
    });

    const open = async (rows: { id: string; createdAt: number }[], tableName = "ticket") => {
      const driver = await ConformanceEnv.openSqlDriver(kind);
      opened.push(driver);
      const ts = driver.dialect.timestampType();
      await driver.database
        .getConnection()
        .execute(
          `CREATE TABLE "${tableName}" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" ${ts} NOT NULL, "updatedAt" ${ts} NOT NULL, "removedAt" ${ts}, "_doc" ${driver.dialect.docColumnType()} NOT NULL)`,
        );
      const table = new RawDocumentTable(tableName, () => driver.database.getConnection(), driver.dialect);
      for (const { id, createdAt } of rows)
        await table.insert({ id, createdAt, updatedAt: createdAt, removedAt: null, _doc: {} });
      return { get: () => driver.database } as unknown as AkanServer;
    };

    const told = async (server: AkanServer, entries: MigrationEntry[]) => {
      const lines: string[] = [];
      const spies = (["warn", "info", "verbose", "error"] as const).map((level) =>
        spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
          lines.push(`${level}: ${String(message)}`);
        }),
      );
      try {
        await new Migrations(entries).tellPending(server);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      return lines;
    };

    test("one line names what is not applied and the command, and none is written once all are", async () => {
      const server = await open([{ id: "a1", createdAt: writtenAt - hour }]);
      const entries = [entryOf(priority), entryOf(heading), entryOf(report, onlyReports)];
      expect(await told(server, entries)).toEqual([
        `warn: 2 migrations are not applied to this database: ${heading}, ${priority}. Rows of an older release may read as empty until they are. Once no older instance runs, oldest first: bun main.js ops migrate apply <id>`,
      ]);
      const runner = new Migrations(entries).runner(server);
      await runner.apply(heading);
      expect(await told(server, entries)).toEqual([
        `warn: 1 migration is not applied to this database: ${priority}. Rows of an older release may read as empty until it is. Once no older instance runs: bun main.js ops migrate apply ${priority}`,
      ]);
      await runner.apply(priority);
      expect(await told(server, entries)).toEqual([]);
      await runner.rollback(priority);
      expect(await told(server, entries)).toHaveLength(1);
    });

    test("an empty database has nothing to migrate, and rows newer than a migration may still need it", async () => {
      expect(await told(await open([]), [entryOf(heading)])).toEqual([]);
      const [line = ""] = await told(await open([{ id: "a1", createdAt: writtenAt + hour }]), [entryOf(heading)]);
      expect(line).toStartWith(`warn: 1 migration is not applied to this database: ${heading}.`);
    });

    test("rows left in a table no model owns any more count as old ones", async () => {
      const server = await open([{ id: "a1", createdAt: writtenAt - hour }], "topping");
      expect(await told(server, [entryOf(heading)])).toHaveLength(1);
    });

    test("one that cannot be loaded is named as well, and a long list is cut", async () => {
      const server = await open([{ id: "a1", createdAt: writtenAt - hour }]);
      const broken: MigrationEntry = { id: heading, checksum: "c1", load: () => Promise.reject(new Error("gone")) };
      expect((await told(server, [broken]))[0]).toContain(heading);
      const many = Array.from({ length: 8 }, (_, idx) => entryOf(`20261225020${idx}_step${idx}`));
      const [line = ""] = await told(server, many);
      expect(line).toContain("8 migrations are not applied");
      expect(line).toContain("_step4 and 3 more");
      expect(line).not.toContain("_step5");
    });

    const developing = (arrivals?: Record<string, number>) => {
      process.env.AKAN_COMMAND_TYPE = "start";
      process.env.AKAN_PUBLIC_APP_NAME = "shop";
      if (arrivals) process.env.AKAN_DEV_MIGRATIONS = JSON.stringify(arrivals);
      else delete process.env.AKAN_DEV_MIGRATIONS;
    };

    test("`akan start` names those that came after a row of this database, with its own command", async () => {
      const server = await open([{ id: "a1", createdAt: writtenAt }]);
      const entries = [entryOf(heading), entryOf(priority), entryOf(report, onlyReports)];
      const pulled = writtenAt + hour;
      developing({ [heading]: pulled, [priority]: pulled, [report]: pulled });
      expect(await told(server, entries)).toEqual([
        `warn: 2 migrations are not applied to this database: ${heading}, ${priority}. Older rows may read as empty until they are, and they may write over what you type into them. Run, oldest first: akan migrate shop apply <id>`,
      ]);
      developing({ [heading]: writtenAt - hour, [priority]: pulled });
      expect(await told(server, entries)).toEqual([
        `warn: 1 migration is not applied to this database: ${priority}. Older rows may read as empty until it is, and it may write over what you type into them. Run akan migrate shop apply ${priority}`,
      ]);
      await new Migrations(entries).runner(server).apply(priority);
      expect(await told(server, entries)).toEqual([]);
    });

    test("`akan start` finds an older row whose id sorts after a newer one's", async () => {
      const server = await open([
        { id: "a1", createdAt: writtenAt + hour },
        { id: "a2", createdAt: writtenAt - hour },
        { id: "a3", createdAt: writtenAt + hour },
      ]);
      developing({ [heading]: writtenAt - 2 * hour, [priority]: writtenAt });
      expect(await told(server, [entryOf(heading), entryOf(priority)])).toEqual([
        expect.stringContaining(`1 migration is not applied to this database: ${priority}.`),
      ]);
    });

    test("`akan start` says nothing over an empty database, rows newer than every migration, or a second time", async () => {
      developing({ [heading]: writtenAt });
      expect(await told(await open([]), [entryOf(heading)])).toEqual([]);
      const server = await open([{ id: "a1", createdAt: writtenAt + hour }]);
      expect(await told(server, [entryOf(heading)])).toEqual([]);
      developing();
      expect(await told(await open([{ id: "a1", createdAt: writtenAt - hour }]), [entryOf(heading)])).toEqual([]);
    });

    test("another replica says nothing, and a database that does not answer stops no server", async () => {
      const server = await open([{ id: "a1", createdAt: writtenAt - hour }]);
      process.env.AKAN_REPLICA_IDX = "1";
      expect(await told(server, [entryOf(heading)])).toEqual([]);
      process.env.AKAN_REPLICA_IDX = "0";
      const away = {
        get: () => {
          throw new Error("closed");
        },
      } as unknown as AkanServer;
      expect(await told(away, [entryOf(heading)])).toEqual([
        "verbose: Which migrations are applied could not be read: closed",
      ]);
    });
  });
};

for (const kind of ConformanceEnv.sqlDrivers("pending migrations")) describeDriver(kind);
