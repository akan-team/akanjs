import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type LogRecord, logSeverity } from "akanjs/common";
import { TestFolders } from "../../test/testFolders";
import { LogControlError } from "./logControlError";
import { LogControlSocket } from "./logControlSocket";
import { LogHub, type LogHubEntry } from "./logHub";
import { makeLogRecord } from "./logRecord.fixture";
import { LogControlUnavailableError, LogTailClient } from "./logTailClient";

const record = (message: string, overrides: Partial<LogRecord> = {}) =>
  makeLogRecord(message, {
    at: Date.now(),
    level: "warn",
    sev: logSeverity.warn,
    origin: "http",
    traceId: "t-1",
    endpoint: "mutation:refund",
    ...overrides,
  });

describe("LogTailClient", () => {
  let dir: string;
  let hub: LogHub;
  let control: LogControlSocket;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "akan-ltc-"));
    hub = new LogHub();
    control = new LogControlSocket(hub, dir);
    await control.start();
  });

  afterAll(async () => {
    await control.stop();
    hub.close();
    await TestFolders.remove(dir);
  });

  test("names the socket the server binds", () => {
    expect(LogTailClient.socketPath(dir)).toBe(control.path);
  });

  test("subscribes, streams matching records, and answers history in order", async () => {
    const seen: LogHubEntry[] = [];
    const client = await LogTailClient.connect(control.path, { onRecord: (entry) => seen.push(entry) });
    const subscribed = await client.subscribe({ level: "warn" });
    expect(subscribed.query).toEqual({ minSev: logSeverity.warn });
    hub.ingest(record("first"));
    hub.ingest(record("quiet", { level: "info", sev: logSeverity.info }));
    for (let idx = 0; idx < 50 && seen.length < 1; idx += 1) await new Promise((r) => setTimeout(r, 5));
    expect(seen.map((entry) => entry.record.message)).toEqual(["first"]);
    const history = await client.history({ trace: "t-1" });
    expect(history.entries.map((entry) => entry.record.message)).toEqual(["first", "quiet"]);
    expect((await client.coverage()).count).toBe(2);
    await client.unsubscribe(subscribed.id);
    expect(hub.floor).toBeNull();
    client.close();
    expect(client.closed).toBe(true);
  });

  test("replay delivers the buffer before live records", async () => {
    const seen: string[] = [];
    const client = await LogTailClient.connect(control.path, { onRecord: (entry) => seen.push(entry.record.message) });
    await client.subscribe({ grep: "first" }, { replay: 5 });
    for (let idx = 0; idx < 50 && seen.length < 1; idx += 1) await new Promise((r) => setTimeout(r, 5));
    expect(seen).toEqual(["first"]);
    client.close();
  });

  describe("text that has more bytes than letters, past what one write takes", () => {
    const count = 1_500;
    const korean = "주문이 접수되었습니다 고객에게 알림을 보냅니다 🙂 ".repeat(4);
    const messageOf = (index: number) => `#${index} ${korean}`;
    let ownDir: string;
    let ownHub: LogHub;
    let ownControl: LogControlSocket;

    beforeAll(async () => {
      ownDir = await mkdtemp(path.join(os.tmpdir(), "akan-ltk-"));
      ownHub = new LogHub({ suppressPerSecond: 1e9 });
      ownControl = new LogControlSocket(ownHub, ownDir);
      await ownControl.start();
      for (let index = 0; index < count; index += 1) ownHub.ingest(record(messageOf(index)));
    });

    afterAll(async () => {
      await ownControl.stop();
      ownHub.close();
      await rm(ownDir, { recursive: true, force: true });
    });

    test("history answers with every record whole", async () => {
      const client = await LogTailClient.connect(ownControl.path, { onRecord: () => undefined });
      const history = await client.history({});
      expect(history.entries.map((entry) => entry.record.message)).toEqual(
        Array.from({ length: count }, (_, index) => messageOf(index)),
      );
      client.close();
    }, 10_000);

    test("a replay arrives whole and in order", async () => {
      const seen: string[] = [];
      const client = await LogTailClient.connect(ownControl.path, {
        onRecord: (entry) => seen.push(entry.record.message),
      });
      await client.subscribe({}, { replay: count });
      for (let turn = 0; turn < 200 && seen.length < count; turn += 1) await Bun.sleep(10);
      expect(seen).toEqual(Array.from({ length: count }, (_, index) => messageOf(index)));
      client.close();
    }, 10_000);

    test("an answer is never left out behind the records that wait, which may be", async () => {
      const dropped: number[] = [];
      const client = await LogTailClient.connect(ownControl.path, {
        onRecord: () => undefined,
        onEvent: (response) => {
          if (response.type === "dropped") dropped.push(response.count);
        },
      });
      const subscribed = await client.subscribe({});
      for (let index = 0; index < count * 2; index += 1) ownHub.ingest(record(messageOf(index)));
      expect((await client.coverage()).count).toBeGreaterThan(count);
      await client.unsubscribe(subscribed.id);
      expect(dropped.length).toBeGreaterThan(0);
      client.close();
    }, 10_000);
  });

  test("a missing socket is a distinct error naming the path", async () => {
    const missing = path.join(dir, "nope.sock");
    await expect(LogTailClient.connect(missing, { onRecord: () => undefined })).rejects.toBeInstanceOf(
      LogControlUnavailableError,
    );
  });

  test("a request on a closed client is refused with its code", async () => {
    const client = await LogTailClient.connect(control.path, { onRecord: () => undefined });
    client.close();
    await expect(client.coverage()).rejects.toBeInstanceOf(LogControlError);
    await expect(client.coverage()).rejects.toMatchObject({ code: "socketClosed" });
  });

  test("describes what the buffer covers", () => {
    expect(LogTailClient.describeCoverage({ count: 0, oldestSeq: null, newestSeq: null, from: null, to: null })).toBe(
      "buffer is empty",
    );
    expect(
      LogTailClient.describeCoverage({ count: 12, oldestSeq: 1, newestSeq: 12, from: 1_000, to: 200_000 }, 253_000),
    ).toBe("buffer covers last 4m12s (12 records)");
    expect(LogTailClient.formatDuration(3_723_000)).toBe("1h02m");
    expect(LogTailClient.formatDuration(9_000)).toBe("9s");
  });
});
