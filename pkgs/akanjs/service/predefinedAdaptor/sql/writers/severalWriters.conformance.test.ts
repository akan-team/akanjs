import { afterAll, beforeAll, describe, test } from "bun:test";
import { Logger } from "akanjs/common";
import { ConformanceEnv, type SqlDriverKind } from "../../../../test/conformance";
import { WritersSeed } from "./WritersSeed.fixture";
import { WritersTable } from "./WritersTable.fixture";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`several writers at once on two servers (${kind})`, () => {
    const { level } = Logger;
    let table: WritersTable;
    beforeAll(async () => {
      Logger.setLevel("error");
      table = await WritersTable.open(kind);
    });
    afterAll(async () => {
      await table?.close();
      Logger.setLevel(level);
    });

    for (const seeds of WritersSeed.groups(kind))
      test(`leave what some order of their writes does, for seeds ${seeds[0]} to ${seeds.at(-1)}`, async () => {
        await WritersSeed.run(table, seeds);
      }, 600_000);
  });
};

for (const kind of ConformanceEnv.sqlDrivers("several writers")) describeDriver(kind);
