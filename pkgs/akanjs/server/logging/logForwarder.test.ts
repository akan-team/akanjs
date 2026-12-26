import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Logger, type LogRecord, logSeverity } from "akanjs/common";
import type { AkanIpcMessage } from "akanjs/service";
import { TestFolders } from "../../test/testFolders";
import { LogForwarder } from "./logForwarder";
import { makeLogRecord } from "./logRecord.fixture";

type LogBatch = Extract<AkanIpcMessage, { type: "log.records" }>;

const record = (message: string, overrides: Partial<LogRecord> = {}) => makeLogRecord(message, { at: 1, ...overrides });

const collect = () => {
  const sent: LogBatch[] = [];
  const send = (message: AkanIpcMessage) => {
    if (message.type === "log.records") sent.push(message);
  };
  return { sent, send };
};

afterEach(() => {
  Logger.setLevel("info");
  Logger.setFileLevel("trace");
});

describe("LogForwarder", () => {
  test("AKAN_LOG_STREAM forwards every level from the start with 1 or true", () => {
    const previous = process.env.AKAN_LOG_STREAM;
    try {
      for (const value of ["1", "true"]) {
        process.env.AKAN_LOG_STREAM = value;
        const forwarder = new LogForwarder(collect().send);
        expect(forwarder.minSev).toBe(0);
        forwarder.close();
      }
      process.env.AKAN_LOG_STREAM = "yes";
      const forwarder = new LogForwarder(collect().send);
      expect(forwarder.minSev).toBeNull();
      forwarder.close();
    } finally {
      if (previous === undefined) delete process.env.AKAN_LOG_STREAM;
      else process.env.AKAN_LOG_STREAM = previous;
    }
  });

  test("sends nothing until a level is set, then batches by count", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send, { maxRecords: 2 });
    forwarder.push(record("ignored"));
    expect(sent).toEqual([]);
    forwarder.setMinSev(0);
    forwarder.push(record("a"));
    expect(sent).toEqual([]);
    forwarder.push(record("b"));
    expect(sent.length).toBe(1);
    expect(sent[0]?.records.map((entry) => entry.message)).toEqual(["a", "b"]);
    forwarder.close();
  });

  test("flushes a partial batch on the timer", async () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send, { flushMs: 5 });
    forwarder.setMinSev(0);
    forwarder.push(record("late"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent.length).toBe(1);
    forwarder.close();
  });

  test("splits a batch by bytes", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send, { maxBytes: 1_000, maxMessageChars: 700 });
    forwarder.setMinSev(0);
    forwarder.push(record("x".repeat(600)));
    forwarder.push(record("y".repeat(600)));
    forwarder.flush();
    expect(sent.map((batch) => batch.records.length)).toEqual([1, 1]);
    forwarder.close();
  });

  test("clips a message longer than the cap and says how much went", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send, { maxMessageChars: 100 });
    forwarder.setMinSev(0);
    forwarder.push(record("x".repeat(600)));
    forwarder.flush();
    expect(sent[0]?.records[0]?.message).toBe(`${"x".repeat(100)}…[truncated 500 chars]`);
    forwarder.close();
  });

  test("drops the oldest past the queue cap and reports the count with the next batch", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send, { maxQueue: 2, maxRecords: 10 });
    forwarder.setMinSev(0);
    forwarder.push(record("1"));
    forwarder.push(record("2"));
    forwarder.push(record("3"));
    forwarder.flush();
    expect(sent[0]?.records.map((entry) => entry.message)).toEqual(["2", "3"]);
    expect(sent[0]?.dropped).toBe(1);
    forwarder.close();
  });

  test("holds what is queued while the gateway takes nothing, and counts what no longer fits", () => {
    const sent: LogBatch[] = [];
    const taken: (() => void)[] = [];
    const forwarder = new LogForwarder(
      (message, onSent) => {
        if (message.type === "log.records") sent.push(message);
        if (onSent) taken.push(onSent);
      },
      { maxRecords: 2, maxQueue: 5, maxUnsent: 3 },
    );
    forwarder.setMinSev(0);
    for (let index = 0; index < 20; index += 1) forwarder.push(record(`${index}`));
    expect(sent).toHaveLength(3);

    while (taken.length) taken.shift()?.();
    const received = sent.flatMap((batch) => batch.records.map((entry) => entry.message));
    expect(received).toEqual([..."012345", "15", "16", "17", "18", "19"]);
    expect(sent.reduce((sum, batch) => sum + (batch.dropped ?? 0), 0)).toBe(9);
    forwarder.close();
  });

  test("flush() sends what is queued even while the gateway takes nothing, as the sender may be about to end", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send, { maxRecords: 1, maxUnsent: 1 });
    forwarder.setMinSev(0);
    forwarder.push(record("a"));
    forwarder.push(record("b"));
    expect(sent).toHaveLength(1);
    forwarder.flush();
    expect(sent.flatMap((batch) => batch.records.map((entry) => entry.message))).toEqual(["a", "b"]);
    forwarder.close();
  });

  test("close() resolves once the gateway has taken every batch, not only the last of them", async () => {
    const taken: (() => void)[] = [];
    const forwarder = new LogForwarder((_message, onSent) => void (onSent && taken.push(onSent)), { maxRecords: 1 });
    forwarder.setMinSev(0);
    forwarder.push(record("a"));
    let closed = false;
    const closing = forwarder.close().then(() => {
      closed = true;
    });
    await Bun.sleep(20);
    expect(closed).toBe(false);
    taken.shift()?.();
    await closing;
  });

  test("records dropped before they reached this process are told with the next batch", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send);
    forwarder.setMinSev(0);
    forwarder.pushMany([record("a")], 7);
    forwarder.flush();
    expect(sent[0]).toMatchObject({ dropped: 7 });
    forwarder.close();
  });

  test("below the floor is dropped, raw lines pass", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send);
    forwarder.setMinSev(logSeverity.warn);
    forwarder.push(record("info"));
    forwarder.push(record("banner", { level: null, sev: 0 }));
    forwarder.push(record("warn", { level: "warn", sev: logSeverity.warn }));
    forwarder.flush();
    expect(sent[0]?.records.map((entry) => entry.message)).toEqual(["banner", "warn"]);
    forwarder.close();
  });

  test("installs a Logger sink at the floor and removes it on null", () => {
    const { sent, send } = collect();
    const forwarder = new LogForwarder(send);
    Logger.setLevel("error");
    forwarder.setMinSev(logSeverity.warn);
    expect(forwarder.active).toBe(true);
    Logger.info("not forwarded", "", "ForwarderTest");
    Logger.warn("forwarded", "", "ForwarderTest");
    forwarder.flush();
    expect(sent.length).toBe(1);
    expect(sent[0]?.records.map((entry) => entry.message)).toEqual(["forwarded"]);
    forwarder.setMinSev(null);
    expect(forwarder.active).toBe(false);
    Logger.warn("after", "", "ForwarderTest");
    forwarder.flush();
    expect(sent.length).toBe(1);
    forwarder.close();
  });
});

describe("LogForwarder in an ndjson deployment", () => {
  afterEach(() => {
    Logger.format = "text";
  });

  test("starts forwarding at the stdout level on its own, and a subscriber can only lower that", () => {
    Logger.format = "ndjson";
    const sent: AkanIpcMessage[] = [];
    const forwarder = new LogForwarder((message) => sent.push(message), { flushMs: 1 });
    try {
      expect(forwarder.active).toBe(true);
      expect(forwarder.minSev).toBe(logSeverity[Logger.level]);
      forwarder.setMinSev(logSeverity.error);
      expect(forwarder.minSev).toBe(logSeverity[Logger.level]);
      forwarder.setMinSev(0);
      expect(forwarder.minSev).toBe(0);
      forwarder.setMinSev(null);
      expect(forwarder.minSev).toBe(logSeverity[Logger.level]);
      expect(forwarder.active).toBe(true);
    } finally {
      forwarder.close();
    }
  });
});

describe("LogForwarder promoted records", () => {
  test("a flight or debug record passes the floor a subscriber set", () => {
    const sent: LogBatch[] = [];
    const forwarder = new LogForwarder((message) => sent.push(message as LogBatch), { flushMs: 1 });
    try {
      forwarder.setMinSev(logSeverity.warn);
      forwarder.push(record("dropped", { level: "trace", sev: logSeverity.trace }));
      forwarder.push(record("promoted", { level: "trace", sev: logSeverity.trace, attrs: { flight: true } }));
      forwarder.push(record("asked", { level: "debug", sev: logSeverity.debug, attrs: { debug: true } }));
      forwarder.flush();
      expect(sent.flatMap((batch) => batch.records.map((entry) => entry.message))).toEqual(["promoted", "asked"]);
    } finally {
      forwarder.close();
    }
  });
});

describe("LogForwarder over Bun IPC", () => {
  test("delivers the last batch before close() resolves, so an exit right after keeps it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-log-forwarder-"));
    const childPath = path.join(dir, "child.ts");
    fs.writeFileSync(
      childPath,
      `import { LogForwarder } from ${JSON.stringify(path.join(import.meta.dir, "logForwarder.ts"))};
import { makeLogRecord } from ${JSON.stringify(path.join(import.meta.dir, "logRecord.fixture.ts"))};
const forwarder = new LogForwarder((message, onSent) => process.send?.(message, undefined, undefined, onSent));
forwarder.setMinSev(0);
forwarder.push(makeLogRecord("x".repeat(12 * 1024)));
await forwarder.close();
process.exit(0);
`,
    );
    const received: number[] = [];
    const closed = Promise.withResolvers<void>();
    const proc = Bun.spawn(["bun", childPath], {
      ipc: (message: AkanIpcMessage) => {
        if (message.type === "log.records") received.push(...message.records.map((entry) => entry.message.length));
      },
      onDisconnect: () => closed.resolve(),
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      await Promise.all([proc.exited, closed.promise]);
      expect(received).toEqual([12 * 1024]);
    } finally {
      TestFolders.removeNow(dir);
    }
  }, 20_000);
});
