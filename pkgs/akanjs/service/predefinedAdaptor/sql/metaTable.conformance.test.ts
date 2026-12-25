import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { ConformanceEnv, type SqlDriver } from "../../../test/conformance";
import { queryPlanOf } from "./sentStatements.fixture";

describe.each(ConformanceEnv.sqlDrivers("meta table"))("the keys of one table (%s)", (kind) => {
  const own = ["index:item:", "index:item:a_0", "index:item:Z", "index:item:기", "index:item:\u{1f600}"];
  const others = [
    "index:ite",
    "index:item",
    "index:item;",
    "index:itemA:a",
    "index:items:a",
    "index:Item:a",
    "members:item:a",
  ];
  let driver: SqlDriver;

  beforeAll(async () => {
    driver = await ConformanceEnv.openSqlDriver(kind);
    for (const key of [...own, ...others]) await driver.database.setMeta(key, key);
  });

  afterAll(async () => {
    await driver.close();
  });

  test("are those that begin with its prefix, whatever order the database sorts text in", async () => {
    const listed = await driver.database.listMeta("index:item:");
    expect(listed.map(({ key }) => key).sort()).toEqual([...own].sort());
  });

  test.if(kind === "sqlite")("are found by the key's index, not among the keys of every table", async () => {
    const prepared = spyOn(driver.database.getConnection(), "prepare");
    await driver.database.listMeta("index:item:");
    const [sql = ""] = prepared.mock.calls.at(-1) ?? [];
    prepared.mockRestore();
    expect(await queryPlanOf(driver, { sql, params: [] })).toMatch(
      /^SEARCH _akan_meta USING INDEX .*key>\? AND key<\?/,
    );
  });
});
