import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TestFolders } from "../../test/testFolders";
import { RotatingLogWriter } from "./rotatingLogWriter";

const akanApp = { appName: "akan", environment: "local", operationMode: "local" };

describe("RotatingLogWriter", () => {
  let tmp = "";
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "akan-logs-"));
  });
  afterEach(() => TestFolders.remove(tmp));

  test("AKAN_LOG_TO_FILE turns file logging off with 0 or false", () => {
    const previous = process.env.AKAN_LOG_TO_FILE;
    try {
      for (const value of ["0", "false", "FALSE"]) {
        process.env.AKAN_LOG_TO_FILE = value;
        expect(RotatingLogWriter.fromRuntimeDir(tmp)).toBeNull();
      }
    } finally {
      if (previous === undefined) delete process.env.AKAN_LOG_TO_FILE;
      else process.env.AKAN_LOG_TO_FILE = previous;
    }
  });

  test("rotates by size and sanitizes filename parts", async () => {
    const writer = new RotatingLogWriter({
      logDir: tmp,
      appName: "my/app",
      environment: "local env",
      operationMode: "local",
      maxSizeBytes: 10,
      now: () => new Date(2026, 4, 25, 10),
    });

    writer.write("gateway", "12345\n");
    writer.write("gateway", "67890\n");
    await writer.close();

    expect((await readdir(tmp)).sort()).toEqual([
      "my_app-local_env-local-2026-05-25-gateway-0001.log",
      "my_app-local_env-local-2026-05-25-gateway-0002.log",
    ]);
  });

  test("rotates by local date", async () => {
    let now = new Date(2026, 4, 25, 23);
    const writer = new RotatingLogWriter({ logDir: tmp, ...akanApp, maxSizeBytes: 1024, now: () => now });

    writer.write("0-federation", "before\n");
    now = new Date(2026, 4, 26, 0);
    writer.write("0-federation", "after\n");
    await writer.close();

    expect((await readdir(tmp)).sort()).toEqual([
      "akan-local-local-2026-05-25-0-federation-0001.log",
      "akan-local-local-2026-05-26-0-federation-0001.log",
    ]);
  });

  test("continues with the next sequence on restart", async () => {
    const options = { logDir: tmp, ...akanApp, maxSizeBytes: 1024, now: () => new Date(2026, 4, 25, 10) };

    const first = new RotatingLogWriter(options);
    first.write("gateway", "first\n");
    await first.close();

    const second = new RotatingLogWriter(options);
    second.write("gateway", "second\n");
    await second.close();

    expect((await readdir(tmp)).sort()).toEqual([
      "akan-local-local-2026-05-25-gateway-0001.log",
      "akan-local-local-2026-05-25-gateway-0002.log",
    ]);
  });

  test.skipIf(process.platform === "win32")("creates each log file readable by its owner only", async () => {
    const now = () => new Date(2026, 4, 25, 10);
    const writer = new RotatingLogWriter({ logDir: tmp, ...akanApp, maxSizeBytes: 1024, now });
    writer.write("gateway", "private\n");
    await writer.close();
    const shared = new RotatingLogWriter({ logDir: tmp, ...akanApp, maxSizeBytes: 1024, fileMode: 0o640, now });
    shared.write("0-federation", "shared\n");
    await shared.close();
    const modeOf = async (name: string) => (await stat(join(tmp, name))).mode & 0o777;
    expect(await modeOf("akan-local-local-2026-05-25-gateway-0001.log")).toBe(0o600);
    expect(await modeOf("akan-local-local-2026-05-25-0-federation-0001.log")).toBe(0o640);
  });

  test("reads AKAN_LOG_FILE_MODE as an octal mode only, and warns before falling back to 600", () => {
    const warnings: string[] = [];
    const warn = (message: string) => void warnings.push(message);
    expect(RotatingLogWriter.fileMode("644", warn)).toBe(0o644);
    expect(RotatingLogWriter.fileMode("0640", warn)).toBe(0o640);
    expect(RotatingLogWriter.fileMode(undefined, warn)).toBe(0o600);
    expect(RotatingLogWriter.fileMode("680", warn)).toBe(0o600);
    expect(RotatingLogWriter.fileMode("rw-r--r--", warn)).toBe(0o600);
    expect(warnings).toHaveLength(2);
  });

  const read = async (name: string) => await readFile(join(tmp, name), "utf8");

  test("keeps the order of lines that come faster than they are written, and splits them at the size limit", async () => {
    const now = () => new Date(2026, 4, 25, 10);
    const writer = new RotatingLogWriter({ logDir: tmp, ...akanApp, maxSizeBytes: 1_000, now });
    const lines = Array.from({ length: 300 }, (_, index) => `한글 ${index}\n`);
    for (const line of lines) writer.write("gateway", line);
    await writer.close();

    const names = (await readdir(tmp)).sort();
    expect(names.length).toBeGreaterThan(2);
    expect((await Promise.all(names.map(read))).join("")).toBe(lines.join(""));
    for (const name of names) expect((await stat(join(tmp, name))).size).toBeLessThanOrEqual(1_000);
  });

  test("writes again once its folder can be made, and tells of the lines lost before that in two warnings", async () => {
    const warnings: string[] = [];
    const logDir = join(tmp, "blocked", "logs");
    await writeFile(join(tmp, "blocked"), "a file where the folder goes");
    const writer = new RotatingLogWriter({ logDir, ...akanApp, warn: (message) => void warnings.push(message) });
    for (const line of ["1\n", "2\n", "3\n"]) {
      writer.write("gateway", line);
      await Bun.sleep(20);
    }
    expect(warnings).toHaveLength(1);

    await rm(join(tmp, "blocked"));
    writer.write("gateway", "4\n");
    await writer.close();
    expect(await Promise.all((await readdir(logDir)).map((name) => readFile(join(logDir, name), "utf8")))).toEqual([
      "4\n",
    ]);
    expect(warnings.map((message) => Number(/(\d+) log lines?/.exec(message)?.[1]))).toEqual([1, 2]);
  });

  test("writes again after its folder was removed under it", async () => {
    const warnings: string[] = [];
    const logDir = join(tmp, "logs");
    const writer = new RotatingLogWriter({ logDir, ...akanApp, warn: (message) => void warnings.push(message) });
    writer.write("gateway", "1\n");
    await writer.close();
    await rm(logDir, { recursive: true });
    writer.write("gateway", "2\n");
    await writer.close();
    writer.write("gateway", "3\n");
    await writer.close();
    expect(await Promise.all((await readdir(logDir)).map((name) => readFile(join(logDir, name), "utf8")))).toEqual([
      "3\n",
    ]);
    expect(warnings).toHaveLength(1);
  });

  test("holds no more than its limit while lines come faster than they are written, and counts the rest", async () => {
    const warnings: string[] = [];
    const warn = (message: string) => void warnings.push(message);
    const writer = new RotatingLogWriter({ logDir: tmp, ...akanApp, maxWaitingBytes: 100, warn });
    for (let index = 0; index < 50; index += 1) writer.write("gateway", "123456789\n");
    await writer.close();
    expect((await Promise.all((await readdir(tmp)).map(read))).join("")).toBe("123456789\n".repeat(10));
    expect(warnings.map((message) => Number(/(\d+) log lines?/.exec(message)?.[1]))).toEqual([1, 39]);
  });

  test("keeps retention per process key", async () => {
    const writer = new RotatingLogWriter({
      logDir: tmp,
      ...akanApp,
      maxSizeBytes: 5,
      maxFiles: 2,
      now: () => new Date(2026, 4, 25, 10),
    });

    writer.write("gateway", "11111\n");
    writer.write("gateway", "22222\n");
    writer.write("gateway", "33333\n");
    writer.write("0-federation", "child\n");
    await writer.close();

    expect((await readdir(tmp)).sort()).toEqual([
      "akan-local-local-2026-05-25-0-federation-0001.log",
      "akan-local-local-2026-05-25-gateway-0002.log",
      "akan-local-local-2026-05-25-gateway-0003.log",
    ]);
  });
});
