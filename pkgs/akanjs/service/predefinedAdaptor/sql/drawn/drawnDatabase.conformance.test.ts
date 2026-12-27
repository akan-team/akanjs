import { afterAll, beforeAll, describe, test } from "bun:test";
import { Logger } from "akanjs/common";
import { ConformanceEnv, type SqlDriverKind } from "../../../../test/conformance";
import { DrawnSeed } from "./DrawnSeed.fixture";

const describeDriver = (kind: SqlDriverKind) => {
  describe(`the database against a model of it (${kind})`, () => {
    const { level } = Logger;
    beforeAll(() => {
      Logger.setLevel("error");
    });
    afterAll(() => {
      Logger.setLevel(level);
    });

    for (const seeds of DrawnSeed.groupsOn(kind))
      test(`answers alike for the cases of seeds ${seeds[0]} to ${seeds.at(-1)}`, async () => {
        const driver = await ConformanceEnv.openSqlDriver(kind, { memory: true });
        try {
          await DrawnSeed.run(driver, seeds);
        } finally {
          await driver.close();
        }
      }, 600_000);
  });
};

for (const kind of ConformanceEnv.sqlDrivers("a drawn table")) describeDriver(kind);
