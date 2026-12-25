import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "akanjs/common";
import { TestFolders } from "../../test/testFolders";
import { LogHubStack } from "./logHubStack";
import { LogStreamRoute } from "./logStreamRoute";

const saved = { token: process.env.AKAN_LOG_STREAM_TOKEN, toFile: process.env.AKAN_LOG_TO_FILE };
const dirs: string[] = [];
const stackIn = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "akan-hub-stack-"));
  dirs.push(dir);
  return new LogHubStack(() => dir, new Logger("LogHubStackTest"));
};

afterEach(() => {
  for (const [key, value] of [
    ["AKAN_LOG_STREAM_TOKEN", saved.token],
    ["AKAN_LOG_TO_FILE", saved.toFile],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const dir of dirs.splice(0)) TestFolders.removeNow(dir);
});

describe("LogHubStack", () => {
  test("attaches one hub however often it is asked, and opening reuses it", async () => {
    const stack = stackIn();
    const hub = stack.attach();
    expect(stack.attach()).toBe(hub);
    expect(await stack.open()).toBe(hub);
    expect(stack.hub).toBe(hub);
    await stack.stop();
    expect(stack.hub).toBeNull();
    expect(hub.closed).toBe(true);
  });

  test("mounts the stream route only with a token, and drops it on stop", async () => {
    delete process.env.AKAN_LOG_STREAM_TOKEN;
    const stack = stackIn();
    expect(stack.stream).toBeNull();
    process.env.AKAN_LOG_STREAM_TOKEN = "a-log-stream-token-long-enough-to-pass";
    const withToken = stackIn();
    const route = withToken.stream;
    expect(route).toBeInstanceOf(LogStreamRoute);
    expect(withToken.stream).toBe(route);
    await withToken.stop();
    expect(withToken.stream).not.toBe(route);
  });

  test("leaves file logging off when AKAN_LOG_TO_FILE says so", async () => {
    process.env.AKAN_LOG_TO_FILE = "false";
    const stack = stackIn();
    stack.attach();
    stack.startFileLogging("gateway");
    expect(stack.writer).toBeNull();
    await stack.stop();
  });
});
