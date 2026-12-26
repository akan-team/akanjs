import { beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TestFolders } from "../../test/testFolders";
import { BackupLedger } from "./backupLedger";

let dir: string;
let main: string;
beforeEach(() => {
  dir = TestFolders.make("akan-ledger").dir;
  main = path.join(dir, "shop-main.db");
  writeFileSync(main, "");
});

const place = "/usb/shop-main-1";

describe("the ledger of a server's backups", () => {
  test("gives all its replicas one line, though they start at the same moment", async () => {
    const ledgers = await Promise.all(Array.from({ length: 5 }, async () => await BackupLedger.open(main)));
    const [first, ...others] = new Set(ledgers.map(({ line }) => line));
    expect(others).toEqual([]);
    expect((await BackupLedger.open(main)).line).toBe(first ?? "");
    await Promise.all(ledgers.map(async (ledger) => await ledger.leave()));
    const next = (await BackupLedger.open(main)).line;
    expect(next).not.toBe(first ?? "");
    expect(new Set(ledgers.map(({ line }) => line))).toEqual(new Set([next]));
  });

  test("loses no record to one that a killed process left half written", async () => {
    const ledger = await BackupLedger.open(main);
    appendFileSync(ledger.file, '{"place":"/usb/sh');
    await ledger.note(place, "a", "whole");
    expect([...(await ledger.copies(place))]).toEqual([["a", "whole"]]);
    expect((await BackupLedger.open(main)).line).toBe(ledger.line);
  });

  test("names what an earlier life of the database left, once", async () => {
    const ledger = await BackupLedger.open(main);
    await ledger.note(place, "a", "whole");
    await ledger.note(place, "b", "gone");
    expect(await BackupLedger.leaveLine(main)).toEqual([{ place, ids: ["a"] }]);
    expect((await BackupLedger.open(main)).left).toEqual([]);
    expect(await BackupLedger.leaveLine(path.join(dir, "new.db"))).toEqual([]);
  });

  test("forgets what is gone once it has grown large", async () => {
    const ledger = await BackupLedger.open(main);
    const gone = Array.from(
      { length: 20_000 },
      (_, at) => `${JSON.stringify({ place, id: `${at}`, state: "gone" })}\n`,
    );
    appendFileSync(ledger.file, gone.join(""));
    await ledger.note(place, "a", "whole");
    const { line } = await BackupLedger.open(main);
    expect(line).toBe(ledger.line);
    expect(readFileSync(ledger.file, "utf8").trim().split("\n")).toHaveLength(2);
    expect(await ledger.newest(place)).toBe("a");
  });
});
