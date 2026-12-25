import { expect, test } from "bun:test";
import { type MigrationEntry, MigrationRunner } from "akanjs/server";
import { RawDocumentTable } from "akanjs/service";
import { ConformanceEnv } from "akanjs/test";

import { mailboxReport } from "./mailboxReport";

test("names the accounts that share a mailbox, shows no address and has no way to write", async () => {
  const driver = await ConformanceEnv.openSqlDriver("sqlite");
  try {
    const connection = driver.database.getConnection();
    await connection.execute(
      `CREATE TABLE "user" ("id" TEXT PRIMARY KEY NOT NULL, "createdAt" INTEGER NOT NULL, "updatedAt" INTEGER NOT NULL, "removedAt" INTEGER, "_doc" TEXT NOT NULL)`,
    );
    const users = new RawDocumentTable("user", () => connection, driver.dialect);
    const member = async (id: string, doc: Record<string, unknown>, removedAt: number | null = null) =>
      await users.insert({ id, createdAt: 1_600_000_000_000, updatedAt: 0, removedAt, _doc: doc });
    await member("typed", { accountId: "Kang@Signup.test", status: "active", verifies: ["password"] });
    await member("google", { accountId: "kang@signup.test", status: "dormant", verifies: ["google"], lastLoginAt: 0 });
    await member("draft", { accountId: "KANG@signup.test", status: "prepare", verifies: [] });
    await member("left", { accountId: "kANG@signup.test", status: "active", verifies: [] }, 1);
    await member("alone", { accountId: "Lee@signup.test", status: "active", verifies: ["email"] });
    await member("phone", { status: "active", verifies: ["phone"] });
    for (let idx = 0; idx < 501; idx++)
      await member(`z${idx}`, { accountId: `m${idx}@signup.test`, status: "active", verifies: [] });

    const id = "202612250900_mailboxes";
    const entry: MigrationEntry = { id, checksum: "c1", load: async () => ({ default: mailboxReport() }) };
    const runner = new MigrationRunner([entry], { database: driver.database, buildId: "build-1" });
    const { summary, items } = await runner.plan(id, {});
    expect(summary).toEqual({ accounts: 504, inOldSpelling: 2, sharedMailboxes: 1 });
    expect(items).toEqual([
      {
        accounts: [
          {
            id: "google",
            status: "dormant",
            verifies: ["google"],
            createdAt: "2020-09-13T12:26:40.000Z",
            lastLoginAt: "1970-01-01T00:00:00.000Z",
          },
          {
            id: "typed",
            status: "active",
            verifies: ["password"],
            createdAt: "2020-09-13T12:26:40.000Z",
            lastLoginAt: null,
          },
        ],
      },
    ]);
    await expect(runner.apply(id, {})).rejects.toThrow(/declares no \.apply\(\)/);
  } finally {
    await driver.close();
  }
});
