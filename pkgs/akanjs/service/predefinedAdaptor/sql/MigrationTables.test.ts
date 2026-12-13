import { describe, expect, test } from "bun:test";
import { MigrationTables } from "./MigrationTables";

describe("MigrationTables", () => {
  test("builds the ledger's tables and index from their definitions", () => {
    expect(MigrationTables.schema({ timestampType: () => "BIGINT" })).toEqual([
      `CREATE TABLE IF NOT EXISTS "_akan_migration_run" ("id" TEXT NOT NULL, "migrationId" TEXT NOT NULL, "kind" TEXT NOT NULL, "status" TEXT NOT NULL, "target" TEXT, "checksum" TEXT NOT NULL, "buildId" TEXT, "params" TEXT, "planHash" TEXT, "summary" TEXT, "actor" TEXT, "checkpoint" TEXT, "startedAt" BIGINT NOT NULL, "finishedAt" BIGINT, "error" TEXT, PRIMARY KEY ("id"))`,
      `CREATE INDEX IF NOT EXISTS "_akan_migration_run_migrationId" ON "_akan_migration_run" ("migrationId", "startedAt")`,
      `CREATE TABLE IF NOT EXISTS "_akan_migration_change" ("runId" TEXT NOT NULL, "seq" INTEGER NOT NULL, "tableName" TEXT NOT NULL, "docId" TEXT NOT NULL, "op" TEXT NOT NULL, "before" TEXT NOT NULL, "after" TEXT NOT NULL, PRIMARY KEY ("runId", "seq"))`,
    ]);
  });

  test("names each table's columns in definition order, and the ledger lists both tables", () => {
    expect(MigrationTables.runTable.columns[0]).toBe("id");
    expect(MigrationTables.runTable.columns).toHaveLength(15);
    expect(MigrationTables.changeTable.columns).toEqual([
      "runId",
      "seq",
      "tableName",
      "docId",
      "op",
      "before",
      "after",
    ]);
    expect(MigrationTables.ledger.map((table) => table.name)).toEqual([MigrationTables.run, MigrationTables.change]);
  });
});
