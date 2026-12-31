import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { AkanError } from "akanjs/base";
import { Logger, type LoggerSink } from "akanjs/common";
import { adapt } from "akanjs/service";
import { buildEndpoint } from "./endpointInfo";
import { type ErrorReportContext, ErrorReporting } from "./errorReporting";
import { Public } from "./guards";
import { RequestTrace } from "./requestTrace";
import { SignalContext } from "./signalContext";
import { reportedTraceOf, runTraced, SignalTrace } from "./trace";

const collect = () => {
  const calls: [Error, ErrorReportContext][] = [];
  ErrorReporting.use((error, context) => {
    calls.push([error, context]);
  });
  return calls;
};
const unset = { traceId: null, endpoint: null, routeId: null, accountId: null, digest: null };

afterEach(() => ErrorReporting.use(null));

describe("ErrorReporting", () => {
  test("hands the reporter an error once, cause kept, after the caller has moved on", async () => {
    const calls = collect();
    const error = new Error("order total failed", { cause: new TypeError("price was undefined") });
    ErrorReporting.report(error, { source: "server", endpoint: "query:orderTotal" });
    ErrorReporting.report(error, { source: "render" });
    expect(calls).toEqual([]);

    await ErrorReporting.flush();
    expect(calls.length).toBe(1);
    expect(calls[0]?.[0]).toBe(error);
    expect(calls[0]?.[0].cause).toMatchObject({ message: "price was undefined" });
    expect(calls[0]?.[1]).toEqual({ ...unset, source: "server", endpoint: "query:orderTotal" });
  });

  test("hands over a thrown value that is not an Error as one, keeping the value as its cause", async () => {
    const calls = collect();
    ErrorReporting.report("lost connection", { source: "process" });
    await ErrorReporting.flush();
    expect(calls[0]?.[0]).toBeInstanceOf(AkanError);
    expect(calls[0]?.[0]).toMatchObject({
      code: "nonErrorThrown",
      message: "lost connection",
      cause: "lost connection",
    });
  });

  test("logs a throwing and a rejecting reporter once each and lets the caller go on", async () => {
    const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    try {
      ErrorReporting.use(() => {
        throw new Error("reporter is down");
      });
      expect(() => ErrorReporting.report(new Error("first"), { source: "server" })).not.toThrow();
      ErrorReporting.report(new Error("second"), { source: "server" });
      await ErrorReporting.flush();
      ErrorReporting.use(async () => {
        await Promise.resolve();
        throw new Error("reporter refused");
      });
      ErrorReporting.report(new Error("third"), { source: "server" });
      ErrorReporting.report(new Error("fourth"), { source: "server" });
      await ErrorReporting.flush();

      expect(warn.mock.calls.map(([line]) => line)).toEqual([
        "The error reporter failed, and later failures are not logged: reporter is down",
        "The error reporter failed, and later failures are not logged: reporter refused",
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  test("names the request of the error on each line the reporter writes, though it runs outside of it", async () => {
    const lines: [string, string | null, string | null][] = [];
    const sink: LoggerSink = ({ record }) => {
      if (record?.name === "Tracker") lines.push([record.message, record.traceId, record.endpoint]);
    };
    const tracker = new Logger("Tracker");
    Logger.addSink(sink);
    const request = new AsyncLocalStorage<string>();
    const ranIn: unknown[] = [];
    ErrorReporting.use(async () => {
      tracker.warn("sending");
      await Bun.sleep(1);
      tracker.warn("sent");
      ranIn.push(request.getStore());
    });
    const trace = SignalTrace.create("orderTotal", "query", "http");
    const failing = async () => {
      ErrorReporting.report(new Error("lost"), { source: "server", ...reportedTraceOf() });
    };
    await request.run("of a customer", async () => await runTraced(trace, failing));
    await ErrorReporting.flush();
    Logger.removeSink(sink);
    const named = [trace?.traceId, "query:orderTotal"];
    expect(trace?.traceId).toBeString();
    expect<unknown>(lines).toEqual([
      ["sending", ...named],
      ["sent", ...named],
    ]);
    expect(ranIn).toEqual([undefined]);
  });

  test("never hands the reporter an error raised while it runs", async () => {
    let calls = 0;
    ErrorReporting.use(() => {
      calls += 1;
      ErrorReporting.report(new Error("raised by the reporter"), { source: "process" });
    });
    ErrorReporting.report(new Error("the real one"), { source: "process" });
    await ErrorReporting.flush();
    await ErrorReporting.flush();
    expect(calls).toBe(1);
  });

  test("hands over at most its caps a minute, process errors the fewest, and says once when it starts skipping", async () => {
    const calls = collect();
    const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const clock = spyOn(performance, "now").mockReturnValue(1_000_000);
    const sources = () => calls.map(([, context]) => context.source);
    try {
      for (let i = 0; i < ErrorReporting.processPerMinute + 5; i += 1)
        ErrorReporting.report(new Error(`rejection ${i}`), { source: "process" });
      await ErrorReporting.flush();
      expect(sources()).toEqual(Array.from({ length: ErrorReporting.processPerMinute }, () => "process"));

      const room = ErrorReporting.perMinute - ErrorReporting.processPerMinute;
      for (let i = 0; i < room + 5; i += 1) ErrorReporting.report(new Error(`crash ${i}`), { source: "server" });
      ErrorReporting.report(new Error("a page failed"), { source: "render" });
      ErrorReporting.report(new Error("a browser failed"), { source: "client" });
      await ErrorReporting.flush();
      expect(calls).toHaveLength(ErrorReporting.perMinute);
      expect(warn.mock.calls.map(([line]) => line)).toEqual([
        "The error reporter got 10 process errors within a minute; further ones are skipped until the rate falls",
        "The error reporter got 600 errors within a minute; further ones are skipped until the rate falls",
      ]);

      clock.mockReturnValue(1_000_000 + 60_000);
      ErrorReporting.report(new Error("a minute later"), { source: "process" });
      await ErrorReporting.flush();
      expect(calls).toHaveLength(ErrorReporting.perMinute + 1);
    } finally {
      clock.mockRestore();
      warn.mockRestore();
    }
  });

  test("hands over at most three render errors of one request, and other requests' and other sources' as before", async () => {
    const calls = collect();
    const first = "0af7651916cd43dd8448eb211c80319c";
    const second = "4bf92f3577b34da6a3ce929d0e0e4736";
    for (let i = 0; i < 5; i += 1) ErrorReporting.report(new Error(`row ${i}`), { source: "render", traceId: first });
    ErrorReporting.report(new Error("another page"), { source: "render", traceId: second });
    ErrorReporting.report(new Error("its endpoint"), { source: "server", traceId: first });
    await ErrorReporting.flush();

    expect(ErrorReporting.renderPerRequest).toBe(3);
    expect(calls.map(([error, context]) => [error.message, context.source])).toEqual([
      ["row 0", "render"],
      ["row 1", "render"],
      ["row 2", "render"],
      ["another page", "render"],
      ["its endpoint", "server"],
    ]);
  });

  test("waits at a flush for a reporter still sending, up to the deadline", async () => {
    let sent = false;
    ErrorReporting.use(async () => {
      await Bun.sleep(20);
      sent = true;
    });
    ErrorReporting.report(new Error("before exit"), { source: "process" });
    await ErrorReporting.flush();
    expect(sent).toBe(true);

    ErrorReporting.use(() => new Promise<void>(() => undefined));
    ErrorReporting.report(new Error("never sent"), { source: "process" });
    const started = performance.now();
    await ErrorReporting.flush(30);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  test("names the account a trace carries by its id alone", () => {
    const trace = SignalTrace.create("orderTotal", "query", "http", RequestTrace.fresh());
    trace?.setAttr("userId", "account-7");
    expect(reportedTraceOf(trace)).toEqual({
      traceId: trace?.traceId ?? null,
      endpoint: "query:orderTotal",
      accountId: "account-7",
    });
  });
});

describe("a server error answer", () => {
  test("reaches the reporter from 500 up with its endpoint and request id, never under 500", async () => {
    const calls = collect();
    const info = buildEndpoint.query(String, { guards: [Public] }).exec(() => "unused");
    const adaptor = new (adapt("errorReportingCrashAdaptor"))();
    const errorLine = spyOn(Logger, "emit").mockImplementation(() => undefined);
    const run = async (statusCode: number) =>
      await SignalContext.run(adaptor, info, "orderTotal", "http", async () => {
        throw new AkanError("taken", "held by another order", { statusCode });
      }).catch((error: unknown) => error);
    const request = RequestTrace.fresh();
    try {
      const crashed = await RequestTrace.run(request, async () => {
        await run(409);
        return await run(503);
      });
      await ErrorReporting.flush();

      expect(calls).toEqual([
        [crashed as Error, { ...unset, source: "server", traceId: request.traceId, endpoint: "query:orderTotal" }],
      ]);
    } finally {
      errorLine.mockRestore();
    }
  });
});
