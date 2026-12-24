import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ConformanceEnv } from "./conformance";
import { TestServer } from "./testServer";

const how = process.env.PROBE_HOW ?? "";
const env = {
  repoName: "akan",
  serveDomain: "example.com",
  appName: "foldersProbe",
  environment: "testing",
  operationMode: "local",
} as const;

test.if(how === "open" || how === "fails")("leaves its driver open", async () => {
  const driver = await ConformanceEnv.openSqlDriver("sqlite");
  await driver.sibling();
  expect(how).toBe("open");
});

test.if(how === "restart")("cannot reopen what it closed", async () => {
  const driver = await ConformanceEnv.openSqlDriver("sqlite");
  const file = driver.database.config as { filePath?: string };
  const { database } = driver;
  await database.onDestroy();
  writeFileSync(file.filePath ?? "", "x".repeat(8192));
  await expect(driver.restart()).rejects.toThrow();
});

test.if(how === "signal")(
  "is stopped on its way",
  async () => {
    await ConformanceEnv.openSqlDriver("sqlite");
    console.info(`OPEN ${readdirSync(tmpdir()).length}`);
    await Bun.sleep(20_000);
  },
  30_000,
);

describe.if(how === "server")("a server the file's own hook stops", () => {
  const server = new TestServer({ ...env }, [], { storage: "tempFile", listen: false });
  beforeAll(async () => await server.init());
  test("runs", () => {
    expect(path.dirname(process.env.AKAN_SQLITE_DIR ?? "")).toBe(tmpdir());
    expect(readdirSync(tmpdir()).length).toBe(2);
  });
  afterAll(async () => await server.terminate());
});
