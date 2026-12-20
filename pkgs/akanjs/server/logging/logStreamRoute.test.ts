import { afterEach, describe, expect, test } from "bun:test";
import { Logger, type LogRecord, logSeverity } from "akanjs/common";
import { isCompressibleContentType } from "../contentEncoding";
import { LogHub } from "./logHub";
import { makeLogRecord } from "./logRecord.fixture";
import { LogStreamRoute } from "./logStreamRoute";

const record = (message: string, overrides: Partial<LogRecord> = {}) =>
  makeLogRecord(message, { origin: "http", endpoint: "mutation:refund", ...overrides });

interface Frame {
  id: number | null;
  data: unknown;
}

const request = (query = "", headers: { [key: string]: string } = {}) =>
  new Request(`http://app/_akan/app/logs${query}`, { headers: { authorization: "Bearer tok", ...headers } });

const dataCount = (text: string) => text.split("data:").length - 1;

//? Counted chunk by chunk: a count over the whole text after every chunk outlasts the read on a slow machine.
const readUntil = async (res: Response, dataFrames: number, timeoutMs = 2_000) => {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("no body");
  const decoder = new TextDecoder();
  const deadline = Date.now() + timeoutMs;
  const parts: string[] = [];
  let seen = 0;
  let tail = "";
  while (seen < dataFrames && Date.now() < deadline) {
    const next = await Promise.race([
      reader.read(),
      new Promise<{ done: true; value: undefined }>((resolve) =>
        setTimeout(() => resolve({ done: true, value: undefined }), Math.max(1, deadline - Date.now())),
      ),
    ]);
    if (next.done) break;
    const part = decoder.decode(next.value, { stream: true });
    parts.push(part);
    seen += dataCount(tail + part);
    tail = (tail + part).slice(1 - "data:".length);
  }
  await reader.cancel().catch(() => undefined);
  return parts.join("");
};

const frames = (text: string): Frame[] =>
  text
    .split("\n\n")
    .filter((frame) => frame.includes("data:"))
    .map((frame) => {
      const id = /^id: (\d+)$/m.exec(frame);
      const data = /^data: (.*)$/m.exec(frame);
      return { id: id ? Number(id[1]) : null, data: JSON.parse(data?.[1] ?? "null") };
    });

describe("LogStreamRoute gate", () => {
  test("does not exist without a token, and warns about one short enough to guess without its value", () => {
    const previous = process.env.AKAN_LOG_STREAM_TOKEN;
    const warnings: string[] = [];
    const removeSink = Logger.addSink(({ level, plainMessage }) => {
      if (level === "warn" && plainMessage.includes("AKAN_LOG_STREAM_TOKEN")) warnings.push(plainMessage);
    });
    delete process.env.AKAN_LOG_STREAM_TOKEN;
    try {
      expect(LogStreamRoute.fromEnv(() => null)).toBeNull();
      process.env.AKAN_LOG_STREAM_TOKEN = " short-reader ";
      expect(LogStreamRoute.fromEnv(() => null)).toBeInstanceOf(LogStreamRoute);
    } finally {
      removeSink();
      if (previous === undefined) delete process.env.AKAN_LOG_STREAM_TOKEN;
      else process.env.AKAN_LOG_STREAM_TOKEN = previous;
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("shorter than");
    expect(warnings[0]).not.toContain("short-reader");
  });

  test("refuses a missing, malformed or wrong bearer, and a stopped hub is 503", () => {
    const route = new LogStreamRoute(() => null, "tok");
    expect(route.handle(new Request("http://app/_akan/app/logs")).status).toBe(401);
    expect(route.handle(request("", { authorization: "tok" })).status).toBe(401);
    expect(route.handle(request("", { authorization: "Bearer toke" })).status).toBe(401);
    expect(route.handle(request("", { authorization: "Bearer tOk" })).status).toBe(401);
    expect(route.handle(request()).status).toBe(503);
  });

  test("reads the bearer as every other gate does: one word after the scheme, in any case and spacing", () => {
    const route = new LogStreamRoute(() => null, "tok");
    expect(route.handle(request("", { authorization: "bearer   tok" })).status).toBe(503);
    for (const authorization of ["Bearer tok extra", "Bearer\ttok", "Bearer tok\tx"])
      expect(route.handle(request("", { authorization })).status).toBe(401);
  });

  test("stops checking a caller's bearer after ten wrong ones, and only that caller's", () => {
    const route = new LogStreamRoute(() => null, "tok");
    const wrong = request("", { authorization: "Bearer wrong-and-much-longer-than-the-token" });
    for (let idx = 0; idx < 10; idx += 1) expect(route.handle(wrong, "10.0.0.1").status).toBe(401);
    expect(route.handle(request(), "10.0.0.1").status).toBe(401);
    expect(route.handle(request(), "10.0.0.2").status).toBe(503);
    expect(route.handle(request()).status).toBe(503);
  });

  test("stays off for a configured token holding whitespace, and never logs the token", () => {
    const previous = process.env.AKAN_LOG_STREAM_TOKEN;
    const messages: string[] = [];
    const removeSink = Logger.addSink((entry) => void messages.push(entry.message));
    process.env.AKAN_LOG_STREAM_TOKEN = "correct horse battery";
    try {
      expect(LogStreamRoute.fromEnv(() => null)).toBeNull();
      expect(messages.some((message) => message.includes("AKAN_LOG_STREAM_TOKEN"))).toBe(true);
      expect(messages.some((message) => message.includes("horse"))).toBe(false);
    } finally {
      removeSink();
      if (previous === undefined) delete process.env.AKAN_LOG_STREAM_TOKEN;
      else process.env.AKAN_LOG_STREAM_TOKEN = previous;
    }
  });
});

describe("LogStreamRoute stream", () => {
  let hub: LogHub;
  afterEach(() => hub?.close());

  test("is an uncompressible event stream carrying the query's matches with the hub seq as id", async () => {
    hub = new LogHub();
    const route = new LogStreamRoute(() => hub, "tok");
    const res = route.handle(request("?level=warn&endpoint=mutation:*"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(isCompressibleContentType(res.headers.get("content-type") ?? "")).toBe(false);
    expect(hub.floor).toBe(logSeverity.warn);
    hub.ingest(record("quiet"));
    hub.ingest(record("loud", { level: "warn", sev: logSeverity.warn }));
    hub.ingest(record("elsewhere", { level: "warn", sev: logSeverity.warn, endpoint: "query:list" }));
    const text = await readUntil(res, 1);
    expect(text.startsWith("retry: 2000\n\n")).toBe(true);
    expect(frames(text)).toEqual([{ id: 2, data: expect.objectContaining({ seq: 2, message: "loud" }) }]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(hub.floor).toBeNull();
  });

  test("resumes after Last-Event-ID, and names the gap the ring has already evicted", async () => {
    hub = new LogHub({ maxRecords: 3 });
    for (let idx = 1; idx <= 5; idx += 1) hub.ingest(record(`m${idx}`));
    const route = new LogStreamRoute(() => hub, "tok");
    const text = await readUntil(route.handle(request("", { "last-event-id": "1" })), 4);
    const seen = frames(text);
    expect(seen[0]).toEqual({
      id: null,
      data: { type: "gap", reason: "ring-buffer-evicted", from: 2, to: 2, missed: 1 },
    });
    expect(seen.slice(1).map((frame) => frame.id)).toEqual([3, 4, 5]);
  });

  test("a resume replays a ring larger than the live bound without dropping any of it", async () => {
    hub = new LogHub({ maxRecords: 5_000, maxBytes: 64 * 1024 * 1024 });
    const pad = "가".repeat(1_024);
    const count = Math.ceil((LogStreamRoute.maxQueuedBytes * 2) / (pad.length * 3));
    for (let idx = 1; idx <= count; idx += 1) hub.ingest(record(`m${idx} ${pad}`));
    const route = new LogStreamRoute(() => hub, "tok");
    const text = await readUntil(route.handle(request("", { "last-event-id": "1" })), count - 1, 5_000);
    const seen = frames(text);
    expect(seen.some((frame) => (frame.data as { type?: string }).type === "dropped")).toBe(false);
    expect(seen.length).toBe(count - 1);
    expect(seen.at(-1)?.id).toBe(count);
  });

  test("a Last-Event-ID from before a restart is answered with a sequence-reset gap", async () => {
    hub = new LogHub();
    hub.ingest(record("fresh"));
    const route = new LogStreamRoute(() => hub, "tok");
    const text = await readUntil(route.handle(request("", { "last-event-id": "999" })), 1);
    expect(frames(text)[0]?.data).toEqual({ type: "gap", reason: "sequence-reset", lastEventId: 999, currentSeq: 1 });
  });

  test("a client that never reads holds a bounded queue and is cut off past the drop limit", async () => {
    hub = new LogHub({ maxRecords: 10 });
    const res = new LogStreamRoute(() => hub, "tok").handle(request());
    const pad = "x".repeat(1_024);
    const fits = Math.ceil(LogStreamRoute.maxQueuedBytes / pad.length);
    let sent = 0;
    while (hub.floor !== null && sent <= fits + LogStreamRoute.maxDropped) hub.ingest(record(`m${sent++} ${pad}`));
    expect(hub.floor).toBeNull();
    expect(sent).toBeGreaterThan(LogStreamRoute.maxDropped + 1);
    await expect(res.body?.getReader().read()).rejects.toThrow("stalled");
  });

  test("delivering records writes no record of its own", async () => {
    hub = new LogHub();
    const removeSink = Logger.addSink((entry) => {
      hub.ingest(entry.record);
    });
    try {
      Logger.setLevel("error");
      const res = new LogStreamRoute(() => hub, "tok").handle(request());
      Logger.info("one", "", "Loop");
      Logger.info("two", "", "Loop");
      Logger.info("three", "", "Loop");
      const text = await readUntil(res, 3);
      expect(frames(text).map((frame) => (frame.data as { message: string }).message)).toEqual(["one", "two", "three"]);
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(hub.size).toBe(3);
    } finally {
      removeSink();
      Logger.setLevel("info");
    }
  });
});
